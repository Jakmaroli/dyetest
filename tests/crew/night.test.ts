import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runNight, type NightOptions } from "../../src/crew/night.ts";
import { nightPaths, readResults } from "../../src/crew/records.ts";
import { verifyLog } from "../../src/crew/verify.ts";
import type { CaseResult } from "../../src/core/types.ts";
import { messages, nightPack } from "./night-pack.ts";

const pack = await nightPack();
let root: string;
let dir: string;
let ran: string[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dyetest-night-"));
  dir = join(root, "one");
  ran = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const result = (caseId: string): CaseResult => ({
  caseId,
  jobId: caseId.split(".").slice(0, 3).join("."),
  startedAt: "2026-01-01T00:00:00.000Z",
  endedAt: "2026-01-01T00:00:00.800Z",
  status: "clean",
  hits: [],
  httpStatus: [200],
});

function night(changes: Partial<NightOptions> = {}): Promise<number> {
  return runNight({
    name: "one",
    targets: ["boldidi"],
    hours: 0,
    runsDir: root,
    workDir: join(root, "work"),
    env: { BOLDIDI_DIR: root },
    load: () => Promise.resolve(pack),
    runCase: (_pack, caseId) => {
      ran.push(caseId);
      return Promise.resolve(result(caseId));
    },
    ...changes,
  });
}

describe("runNight", () => {
  it("runs every job once, saving a checkpoint and a line for each case", async () => {
    expect(await night()).toBe(0);
    expect(ran).toHaveLength(6);
    expect(readResults(dir).map(({ caseId }) => caseId)).toEqual(ran);
    const log = messages(dir);
    expect(log).toContain("[driver] job=boldidi.signup.none case=1/2 clean 0.8s");
    expect(log).toContain("[night] job=boldidi.signup.none done clean=2 leak=0 error=0");
    expect(log.at(-1)).toBe("[night] done cases=6 passes=1 jobs failed=0");
    const path = nightPaths(dir).checkpoint("boldidi.signup.none");
    expect(JSON.parse(await readFile(path, "utf8"))).toHaveProperty("completedNodeIds");
  });

  it("runs nothing again when started again", async () => {
    await night();
    await night({ targets: ["ignored"] });
    expect(ran).toHaveLength(6);
    expect(messages(dir)).toContain("[night] start hours=0 cases already done=6 (restart)");
  });

  it("continues a job from its checkpoint and skips saved cases", async () => {
    const failOn = "boldidi.visit_confirm.none.english.hi";
    const failing = await night({
      runCase: (_pack, caseId) =>
        caseId === failOn
          ? Promise.reject(new Error("disk full"))
          : Promise.resolve(result(caseId)),
    });
    expect(failing).toBe(1);
    expect(messages(dir)).toContain("[night] job=boldidi.visit_confirm.none FAILED disk full");
    expect(readResults(dir)).toHaveLength(5);

    expect(await night()).toBe(0);
    expect(ran).toEqual([failOn]);
    expect(messages(dir)).toContain(
      "[night] RESUME job=boldidi.visit_confirm.none step=drive cases already done=1",
    );
  });

  it("writes the line of a case that was saved but not logged", async () => {
    await night({ only: "boldidi.signup.none" });
    const paths = nightPaths(dir);
    const lines = (await readFile(paths.log, "utf8")).split("\n");
    const cut = lines.findIndex((line) => line.includes("case=2/2 clean"));
    await writeFile(paths.log, `${lines.slice(0, cut).join("\n")}\n`);
    await rm(paths.job("boldidi.signup.none"), { recursive: true });
    ran = [];
    await night();
    expect(ran).toEqual([]);
    expect(messages(dir).filter((line) => line.includes("case=2/2 clean"))).toHaveLength(1);
    expect(messages(dir).filter((line) => line.includes("case=1/2 clean"))).toHaveLength(1);
  });

  /** A clock that only a case moves past the hour, however slow this machine is. */
  function movableClock() {
    const real = Date.now.bind(Date);
    let ahead = 0;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => real() + ahead);
    return { pass: () => (ahead = 3_600_000), restore: () => spy.mockRestore() };
  }

  it("starts further passes with new dye until the time is up", async () => {
    let calls = 0;
    const clock = movableClock();
    await night({
      only: "boldidi.signup.none",
      hours: 1,
      runCase: (_pack, caseId) => {
        ran.push(caseId);
        if (++calls === 3) clock.pass();
        return Promise.resolve(result(caseId));
      },
    });
    clock.restore();
    expect(ran).toContain("boldidi.signup.none.english.en~2");
    expect(ran.length % 2).toBe(0);
    expect(messages(dir)).toContain("[night] pass=2 with new dye");
  });

  it("stops at the end of the current job once the time is up, after pass 1", async () => {
    const clock = movableClock();
    await night({
      hours: 1,
      runCase: (_pack, caseId) => {
        ran.push(caseId);
        if (caseId.endsWith("~2")) clock.pass();
        return Promise.resolve(result(caseId));
      },
    });
    clock.restore();
    // Pass 1 has six cases; pass 2 runs only the two cases of its first job.
    expect(ran).toHaveLength(8);
    expect(messages(dir)).toContain("[night] time is up: pass=2 stops with jobs not run=2");
    expect(messages(dir).at(-1)).toBe("[night] done cases=8 passes=2 jobs failed=0");
    expect(verifyLog(dir, 0)).toEqual([]);
  });

  it("runs the whole first pass even when the time is already up", async () => {
    await night({ hours: 0 });
    expect(ran).toHaveLength(6);
    expect(messages(dir).join()).not.toContain("time is up");
  });

  it("fixes after the first pass, and runs later passes on the fixed code", async () => {
    const seen: string[] = [];
    let calls = 0;
    await night({
      only: "boldidi.signup.none",
      hours: 100 / 3_600_000,
      fix: () => {
        seen.push("fix");
        return Promise.resolve({ boldidi: "/fixed", other: "/x" });
      },
      runCase: async (_pack, caseId, { codeDir, programDir }) => {
        seen.push(`${codeDir === "/fixed" ? "fixed" : "original"} ${String(!!programDir)}`);
        if (++calls === 3) await sleep(150);
        return result(caseId);
      },
    });
    expect(seen).toEqual([
      "original false",
      "original false",
      "fix",
      "fixed true",
      "fixed true",
    ]);
  });

  it("carries on with the code as it was when the fixes cannot be made", async () => {
    await night({ hours: 0, fix: () => Promise.reject(new Error("no git")) });
    expect(messages(dir)).toContain("[night] fixes FAILED no git");
    expect(ran).toHaveLength(6);
  });

  it("stops instead of spinning when a pass can run nothing", async () => {
    const failed = await night({ hours: 1, runCase: () => Promise.reject(new Error("no")) });
    expect(failed).toBe(3);
  });

  it("writes an alive line while it works", async () => {
    await night({
      only: "boldidi.signup.none",
      aliveMs: 10,
      runCase: async (_pack, caseId) => {
        await sleep(60);
        return result(caseId);
      },
    });
    expect(messages(dir)).toContain("[night] alive cases done=1 jobs left=1");
  });

  it("refuses to start without the target's code", async () => {
    await expect(night({ env: {} })).rejects.toThrow("Set BOLDIDI_DIR");
    expect(existsSync(nightPaths(dir).cases)).toBe(false);
  });

  it("drives the real case runner", async () => {
    const failed = await runNight({
      name: "one",
      targets: ["boldidi"],
      only: "boldidi.visit_confirm.llm_down",
      hours: 0,
      runsDir: root,
      workDir: join(root, "work"),
      env: { BOLDIDI_DIR: root },
      load: () => Promise.resolve(pack),
    });
    expect(failed).toBe(0);
    expect(readResults(dir).map(({ status }) => status)).toEqual(["leak", "leak"]);
  }, 20_000);
});
