import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LogEntry } from "../../src/core/log.ts";
import { judge, plugTest, type Evidence } from "../../src/crew/plug.ts";
import { nightPaths } from "../../src/crew/records.ts";
import { verifyLog } from "../../src/crew/verify.ts";

const NIGHT = fileURLToPath(new URL("plug-night.ts", import.meta.url));
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dyetest-plug-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const child = (args: string[]) => () => spawn(process.execPath, args, { stdio: "ignore" });

describe("plugTest", () => {
  it("kills a night, restarts it and finds nothing finished was repeated", async () => {
    const dir = join(root, "plug");
    const start = child(["--import", "tsx", NIGHT, root]);
    const { rows, problems } = await plugTest({ dir, start, killAt: 3 });
    expect(problems).toEqual([]);
    const [saved, skipped, , repeated, twice] = rows.map(([, count]) => count);
    expect(saved).toBeGreaterThanOrEqual(3);
    expect(skipped).toBe(saved);
    expect(repeated).toBeLessThanOrEqual(1);
    expect(twice).toBe(0);
    expect(verifyLog(dir, 0)).toEqual([]);
    expect(existsSync(nightPaths(dir).app)).toBe(false);
  }, 60_000);

  it.each([
    ["process.exit(0)", 60_000],
    ["setInterval(() => {}, 1000)", 100],
  ])("fails when a night saves too little: %s", async (code, timeoutMs) => {
    const start = child(["-e", code]);
    const options = { dir: root, start, killAt: 1, timeoutMs };
    await expect(plugTest(options)).rejects.toThrow("saved 0 cases");
  });
});

const entry = (number: number, key = "t.f.none"): LogEntry => ({
  time: "",
  pid: 1,
  role: "driver",
  message: `job=${key} case=${number}/3 start`,
});

const evidence: Evidence = {
  plan: {
    targets: ["t"],
    jobs: [{ id: "t.f.none", target: "t", slow: false, cases: ["a", "b", "c"] }],
  },
  before: [entry(1), entry(2)],
  after: [entry(2), entry(3)],
  savedBefore: ["a"],
  savedAfter: ["a", "b", "c"],
  errors: 0,
  exitCode: 0,
};

describe("judge", () => {
  it("allows the case in progress to run again", () => {
    expect(judge(evidence)).toEqual({
      rows: [
        ["cases saved before the kill", 1],
        ["skipped after the restart", 1],
        ["run after the restart", 2],
        ["repeated (in progress at the kill)", 1],
        ["finished cases run twice", 0],
      ],
      problems: [],
    });
  });

  it("fails when a finished case ran again", () => {
    const after = [entry(1), entry(2), entry(3)];
    expect(judge({ ...evidence, after }).problems).toEqual([
      "1 finished cases ran twice",
      "2 cases were started twice",
    ]);
  });

  it("fails on a result saved twice, a missing one and a failed restart", () => {
    const savedAfter = ["a", "b", "b"];
    const after = [entry(1, "t.f.none~2"), entry(9)];
    const failed = { ...evidence, after, savedAfter, errors: 2, exitCode: 1 };
    expect(judge(failed).problems).toEqual([
      "1 finished cases ran twice",
      "2 of 3 cases have a result",
      "2 cases ended in an error",
      "The restarted night exited with 1",
    ]);
  });
});
