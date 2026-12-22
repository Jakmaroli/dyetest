import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fixOne } from "../../src/crew/fix-one.ts";
import { runFixes } from "../../src/crew/fixes.ts";
import { nightPaths } from "../../src/crew/records.ts";
import { writeReport } from "../../src/crew/report.ts";
import { readLeaks, saveLeaks } from "../../src/crew/triage.ts";
import { fakeTarget } from "./fake-target.ts";
import { FIX_BOTH, LIMIT } from "./limit-steps.ts";

let target: Awaited<ReturnType<typeof fakeTarget>>;
afterEach(async () => {
  await target.remove();
});

const folderOf = (id: string) => nightPaths(target.dir).fix(id);
const attemptFile = (id: string, number: number, file: string) =>
  readFile(join(folderOf(id), `attempt-${number}`, file), "utf8");
const log = () => readFile(nightPaths(target.dir).log, "utf8");

describe("a usage limit", () => {
  it("pauses fixing, then takes the waiting leaks up again", async () => {
    target = await fakeTarget([LIMIT]);
    const first = await runFixes(target.options);
    expect(first.leaks.map(({ state }) => state)).toEqual(["found", "found"]);
    for (const { waiting } of first.leaks) expect(waiting).toContain("usage limit");
    expect(await target.seen()).toHaveLength(1);
    expect(await log()).toContain("paused on a usage limit, leaks waiting=2");
    const report = await writeReport(target.dir);
    expect(await readFile(report.markdown, "utf8")).toContain("waiting for a usage limit");

    await target.setPlan(FIX_BOTH);
    const second = await runFixes(target.options);
    expect(second.leaks.map(({ state, waiting }) => waiting ?? state)).toEqual([
      "proven",
      "proven",
    ]);
    expect(await log()).toContain("resumed after a usage limit, leaks waiting=2");
    const id = second.leaks[0]!.id;
    // The limit used up no retry, and is not shown to Tirion as a refusal.
    expect(JSON.parse(await attemptFile(id, 2, "gate.json"))).toMatchObject({ try: 1 });
    expect(await attemptFile(id, 2, "brief.md")).not.toContain("last attempt was refused");
  });

  it("does not use up a retry, and keeps the earlier refusal for the next brief", async () => {
    // The first try changes nothing, then the limit comes on the second.
    target = await fakeTarget([{ ...LIMIT, when: "last attempt was refused" }, {}]);
    const { leaks } = await runFixes(target.options);
    const id = leaks[0]!.id;
    expect(leaks[0]?.waiting).toContain("usage limit");

    await target.setPlan([{}]);
    const again = await runFixes(target.options);
    expect(again.leaks[0]).toMatchObject({ state: "needs-human", reason: "The diff is empty" });
    expect(JSON.parse(await attemptFile(id, 3, "gate.json"))).toMatchObject({ try: 2 });
    expect(await attemptFile(id, 3, "brief.md")).toContain("The diff is empty");
    expect(await attemptFile(id, 3, "brief.md")).not.toContain("usage limit");
    expect(JSON.parse(await attemptFile(id, 4, "gate.json"))).toMatchObject({ try: 3 });
    expect(existsSync(join(folderOf(id), "attempt-5"))).toBe(false);
  });

  it.each(["after the verdict was saved", "during the attempt that followed"])(
    "survives a kill %s",
    async (when) => {
      target = await fakeTarget([LIMIT]);
      const { leaks } = await runFixes(target.options);
      const cut = { ...leaks[0]!, state: "fixing" as const };
      if (when.startsWith("after")) delete cut.waiting;
      else await mkdir(join(folderOf(cut.id), "attempt-2"));
      await saveLeaks(target.dir, [cut, leaks[1]!]);

      await target.setPlan(FIX_BOTH);
      const again = await runFixes(target.options);
      expect(again.leaks.map(({ state }) => state)).toEqual(["proven", "proven"]);
      const number = when.startsWith("after") ? 2 : 3;
      expect(JSON.parse(await attemptFile(cut.id, number, "gate.json"))).toMatchObject({ try: 1 });
    },
  );

  it("leaves a leak fixed by hand waiting, and the others as they were", async () => {
    target = await fakeTarget([LIMIT]);
    await runFixes(target.options);
    const leaks = (await readLeaks(target.dir))!;
    await rm(nightPaths(target.dir).leaks);
    for (const leak of leaks) delete leak.waiting;
    await saveLeaks(target.dir, leaks);
    const lines: string[] = [];
    expect(await fixOne(target.options, leaks[0]!.id, (line) => lines.push(line))).toBe(1);
    expect(lines[1]).toContain("usage limit");
    expect((await readLeaks(target.dir))![1]?.waiting).toBeUndefined();
  });
});
