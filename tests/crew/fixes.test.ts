import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Leak } from "../../src/core/types.ts";
import { fixOne } from "../../src/crew/fix-one.ts";
import { runFixes } from "../../src/crew/fixes.ts";
import { nightPaths } from "../../src/crew/records.ts";
import { readLeaks, saveLeaks } from "../../src/crew/triage.ts";
import { fakeTarget, git, type Step } from "./fake-target.ts";

let target: Awaited<ReturnType<typeof fakeTarget>>;
afterEach(async () => {
  await target.remove();
});

/** Plain grouping gives two leaks: the log one and the clip one. */
const FIX_LOG: Step = { when: "log/stdout.log", write: { "leaks.txt": "files\n" } };
const FIX_CLIP: Step = { when: "data/audio", write: { "leaks.txt": "log\n" } };

const byPlace = (leaks: Leak[], place: string) => leaks.find((leak) => leak.place === place)!;
const read = (...path: string[]) => readFile(join(...path), "utf8");

describe("runFixes", () => {
  it("proves each fix on its own, saving what each attempt did", async () => {
    target = await fakeTarget([FIX_LOG, FIX_CLIP]);
    const { leaks, codeDirs } = await runFixes(target.options);
    expect(leaks.map(({ state, reason }) => reason ?? state)).toEqual(["proven", "proven"]);
    const log = byPlace(leaks, "log");
    const folder = nightPaths(target.dir).fix(log.id);
    for (const name of ["brief.md", "tirion-result.json", "diff.patch", "gate.json"]) {
      expect(existsSync(join(folder, "attempt-1", name))).toBe(true);
      expect(existsSync(join(folder, name))).toBe(true);
    }
    expect(await read(folder, "diff.patch")).toContain("-log");
    expect(await read(folder, "brief.md")).toContain("/bin/sh run-tests.sh");
    expect(git(target.repo, "log", "-1", "--format=%s", `dyetest/${log.id}`)).toContain(log.id);
    // The target's own checkout is as it was.
    expect(await read(target.repo, "leaks.txt")).toBe("log\nfiles\n");
    expect(git(target.repo, "status", "--porcelain")).toBe("");
    // Both fixes change the same line, so one stays out of the combined branch.
    expect(await read(codeDirs["boldidi"]!, "leaks.txt")).toMatch(/^(files|log)\n$/);
    expect(await read(nightPaths(target.dir).log)).toContain("clashes with another fix");
  });

  it("combines fixes that do not clash", async () => {
    target = await fakeTarget([
      { ...FIX_LOG, write: { "leaks.txt": "files\n", "a.txt": "a" } },
      { when: "data/audio", exit: 1 },
    ]);
    const { codeDirs } = await runFixes(target.options);
    expect(await read(codeDirs["boldidi"]!, "a.txt")).toBe("a");
    const branches = git(target.repo, "branch", "--list", "dyetest/one-combined");
    expect(branches).toContain("dyetest/one-combined");
  });

  it("gives Tirion the command from the facts and only HOME, USER and PATH", async () => {
    target = await fakeTarget([FIX_LOG, FIX_CLIP]);
    await runFixes(target.options);
    const [first] = await target.seen();
    // The sandbox adds its own temp folder and Omega two markers of its own.
    const added = /^(TMPDIR|TMP|TEMP|_?OMEGA_\w+)$/;
    const passed = Object.keys(first!.env).filter((name) => !added.test(name));
    expect(passed.sort()).toEqual(["HOME", "PATH", "USER"]);
    expect(JSON.stringify(first!.env)).not.toContain("secret");
    const { args, cwd } = first!;
    const value = (flag: string) => args[args.indexOf(flag) + 1];
    expect(value("--cd")).toBe(cwd);
    expect(cwd.startsWith(join(target.root, "trees", "one"))).toBe(true);
    expect(value("--access")).toBe("workspace");
    expect(value("--prompt-permission-mode")).toBe("allow-and-record");
    expect(value("--shell-sandbox")).toBe("best-effort");
    expect(value("--timeout")).toBe("900");
    expect(value("--format")).toBe("result-json");
    expect(args).toContain("--no-memory-auto-save");
    expect(args).not.toContain("--allow-network");
    // Tirion refuses this one with the claude_code provider.
    expect(args).not.toContain("--output-schema");
  });

  it.each<[string, Step, string]>([
    [
      "a usage limit",
      { exit: 1, result: { exit_classification: "provider_error", error: "usage limit" } },
      'Tirion exited 1 (provider_error): "usage limit"',
    ],
    [
      "a model outage",
      { exit: 75, result: { exit_classification: "connection_lost" }, stderr: "no route" },
      "Tirion exited 75 (connection_lost): no route",
    ],
    ["a time-out", { exit: 143, result: null }, "Tirion exited 143 (no result)"],
    ["no result file", { result: null }, "Tirion saved no result"],
  ])("marks the leak needs-human after %s and carries on", async (_name, step, reason) => {
    target = await fakeTarget([{ ...step, when: "log/stdout.log" }, FIX_CLIP]);
    const { leaks } = await runFixes(target.options);
    expect(byPlace(leaks, "log")).toMatchObject({ state: "needs-human" });
    expect(byPlace(leaks, "log").reason).toContain(reason);
    expect(byPlace(leaks, "files").state).toBe("proven");
  });

  it("lets the gate judge a run that Tirion calls incomplete", async () => {
    const incomplete = { exit: 1, result: { exit_classification: "incomplete" } };
    target = await fakeTarget([
      { ...FIX_LOG, ...incomplete },
      { ...incomplete, when: "data/audio", stderr: "a check still fails" },
    ]);
    const { leaks } = await runFixes(target.options);
    expect(byPlace(leaks, "log").state).toBe("proven");
    expect(byPlace(leaks, "files").reason).toBe(
      "Tirion exited 1 (incomplete): a check still fails; The diff is empty",
    );
  });

  it("marks the leak needs-human when Tirion cannot be started", async () => {
    target = await fakeTarget([]);
    const env = { ...target.options.env, PATH: "/usr/bin:/bin", HOME: target.root };
    const { leaks } = await runFixes({ ...target.options, env });
    expect(leaks.every(({ state }) => state === "needs-human")).toBe(true);
  });

  it("marks the leak needs-human when its worktree cannot be made", async () => {
    target = await fakeTarget([]);
    await mkdir(join(target.root, "trees"), { recursive: true });
    await writeFile(join(target.root, "trees", "one"), "in the way");
    const { leaks } = await runFixes(target.options);
    expect(leaks[0]?.reason).toContain("The fix could not be made");
  });

  it("refuses worktrees inside the target", async () => {
    target = await fakeTarget([]);
    const env = { ...target.options.env, DYETEST_WORKTREES: join(target.repo, "trees") };
    await expect(runFixes({ ...target.options, env })).rejects.toThrow("cannot be inside");
  });

  it("leaves decided leaks alone, and takes up an attempt that was cut short", async () => {
    target = await fakeTarget([FIX_LOG, FIX_CLIP]);
    const { leaks } = await runFixes(target.options);
    await runFixes(target.options);
    expect(await target.seen()).toHaveLength(2);

    // Stopped after gate.json was written and before the state was saved.
    await saveLeaks(target.dir, [{ ...leaks[0]!, state: "fixing" }, leaks[1]!]);
    const again = await runFixes(target.options);
    expect(again.leaks[0]?.state).toBe("proven");
    expect(await target.seen()).toHaveLength(2);

    // Stopped while Tirion was still working.
    const half = leaks[1]!;
    await mkdir(join(nightPaths(target.dir).fix(half.id), "attempt-2"), { recursive: true });
    await saveLeaks(target.dir, [leaks[0]!, { ...half, state: "fixing" }]);
    await runFixes(target.options);
    expect(await target.seen()).toHaveLength(3);
    expect(existsSync(join(nightPaths(target.dir).fix(half.id), "attempt-3"))).toBe(true);
  });

  it("needs a night with saved cases", async () => {
    target = await fakeTarget([]);
    await expect(runFixes({ ...target.options, name: "none" })).rejects.toThrow("No night");
  });
});

describe("fixOne", () => {
  it("fixes one leak, can try again, and names the leaks it knows", async () => {
    target = await fakeTarget([{ exit: 1 }]);
    const lines: string[] = [];
    const print = (line: string) => lines.push(line);
    await expect(fixOne(target.options, "nothing", print)).rejects.toThrow("The leaks are: ");
    const id = (await readLeaks(target.dir))![0]!.id;

    expect(await fixOne(target.options, id, print)).toBe(1);
    expect(lines[0]).toBe(`${id}: needs-human`);
    expect(lines[1]).toContain("Why: Tirion exited 1");

    await target.setPlan([FIX_LOG, FIX_CLIP]);
    // The first try and two retries.
    expect(await target.seen()).toHaveLength(3);
    expect(await fixOne(target.options, id, print)).toBe(0);
    expect(lines.at(-1)).toContain("diff.patch");
    expect(await target.seen()).toHaveLength(4);
    expect((await readLeaks(target.dir))![1]?.state).toBe("found");
  });
});
