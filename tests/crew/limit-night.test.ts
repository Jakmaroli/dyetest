import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CaseOptions } from "../../src/drive/case.ts";
import type { TargetPack } from "../../src/drive/target.ts";
import { runFixes } from "../../src/crew/fixes.ts";
import { runNight } from "../../src/crew/night.ts";
import { nightPaths } from "../../src/crew/records.ts";
import { readLeaks } from "../../src/crew/triage.ts";
import { fakeCase, fakeTarget } from "./fake-target.ts";
import { FIX_BOTH, LIMIT } from "./limit-steps.ts";
import { messages } from "./night-pack.ts";

let target: Awaited<ReturnType<typeof fakeTarget>>;
afterEach(async () => {
  vi.restoreAllMocks();
  await target.remove();
});

/** The pass a case belongs to. */
const passOf = (caseId: string) => Number(caseId.split("~")[1] ?? 1);

/** A night that ends during pass `last`. `during` runs as each case of a pass starts. */
function night(last: number, during: (pass: number) => Promise<void> = async () => {}) {
  const real = Date.now.bind(Date);
  let ahead = 0;
  vi.spyOn(Date, "now").mockImplementation(() => real() + ahead);
  const code: (CaseOptions & { pass: number })[] = [];
  const { options } = target;
  const run = runNight({
    ...options,
    targets: ["boldidi"],
    hours: 1,
    fix: async () => (await runFixes(options)).codeDirs,
    runCase: async (pack: TargetPack, caseId: string, given: CaseOptions) => {
      const pass = passOf(caseId);
      code.push({ ...given, pass });
      await during(pass);
      if (pass >= last) ahead = 3_600_000;
      return fakeCase(pack, caseId, given);
    },
  });
  return { run, code };
}

const states = async () =>
  (await readLeaks(target.dir))!.map(({ state, waiting }) => (waiting ? "waiting" : state));
const said = (part: string) => messages(target.dir).filter((line) => line.includes(part));

describe("a night with a usage limit", () => {
  it("takes the leaks up after a later pass and runs the next on the fixed code", async () => {
    target = await fakeTarget([LIMIT]);
    const { run, code } = night(3, async (pass) => {
      if (pass === 2) await target.setPlan(FIX_BOTH);
    });
    expect(await run).toBe(0);
    expect(await states()).toEqual(["proven", "proven"]);
    expect(said("paused on a usage limit")).toHaveLength(1);
    expect(said("resumed after a usage limit")).toHaveLength(1);
    expect(await target.seen()).toHaveLength(3);
    const third = code.find(({ pass }) => pass === 3)!;
    expect(third.codeDir).toContain("combined");
    expect(third.programDir).toBe(target.repo);
  }, 30_000);

  it("rebuilds the combined code, keeping the programs where they are", async () => {
    // The log leak is fixed in the first round, the clip leak only after pass 2.
    target = await fakeTarget([{ ...LIMIT, when: "data/audio" }, ...FIX_BOTH]);
    const { run, code } = night(3, async (pass) => {
      if (pass === 2) await target.setPlan(FIX_BOTH);
    });
    await run;
    expect(await states()).toEqual(["proven", "proven"]);
    for (const pass of [2, 3]) {
      const used = code.find((one) => one.pass === pass)!;
      expect(used.codeDir).toContain("combined");
      expect(used.programDir).toBe(target.repo);
    }
  }, 30_000);

  it("asks a person once the night ends with the limit still there", async () => {
    target = await fakeTarget([LIMIT]);
    await night(3).run;
    expect(await states()).toEqual(["needs-human", "needs-human"]);
    for (const { reason } of (await readLeaks(target.dir))!) {
      expect(reason).toContain("night ended");
      expect(reason).toContain("usage limit");
    }
    // Once after pass 1 and once after pass 2. No time is left after pass 3.
    expect(await target.seen()).toHaveLength(2);
    const report = await readFile(join(target.dir, "report.md"), "utf8");
    expect(report).toContain("2 need you");
    expect(messages(target.dir).at(-1)).toContain("[night] done");
  }, 30_000);

  it("goes on after a kill while the leaks were waiting", async () => {
    target = await fakeTarget([LIMIT]);
    // Killed here: the fixes paused, and the night never ended.
    await runFixes(target.options);
    expect(await states()).toEqual(["waiting", "waiting"]);
    await target.setPlan(FIX_BOTH);
    await night(2).run;
    expect(await states()).toEqual(["proven", "proven"]);
    expect(said("resumed after a usage limit")).toHaveLength(1);
    expect(messages(target.dir).some((line) => line.includes("needs-human"))).toBe(false);
    expect(await readFile(nightPaths(target.dir).leaks, "utf8")).not.toContain("waiting");
  }, 30_000);

  it("does not try a leak refused for another reason again", async () => {
    target = await fakeTarget([{}]);
    await night(3).run;
    expect(await states()).toEqual(["needs-human", "needs-human"]);
    // Three tries for each, all after pass 1.
    expect(await target.seen()).toHaveLength(6);
  }, 30_000);
});
