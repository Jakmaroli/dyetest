import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { jobState, runJob } from "../../src/crew/job.ts";
import { nightPaths, readCaseLines, readResults } from "../../src/crew/records.ts";
import type { CaseResult } from "../../src/core/types.ts";

const ID = "boldidi.signup.none";
const job = {
  id: ID,
  target: "boldidi",
  slow: false,
  cases: ["en", "hi", "kn"].map((language) => `${ID}.english.${language}`),
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dyetest-job-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const result = (caseId: string): CaseResult => ({
  caseId,
  jobId: ID,
  startedAt: "2026-01-01T00:00:00.000Z",
  endedAt: "2026-01-01T00:00:01.000Z",
  status: caseId.endsWith("hi") ? "leak" : "clean",
  hits: [],
  httpStatus: [200],
});

describe("runJob", () => {
  it("resumes the interrupted step, repeating only the unfinished case", async () => {
    const ran: string[] = [];
    let broken = true;
    const runCase = (caseId: string) => {
      ran.push(caseId);
      if (broken && ran.length === 2) return Promise.reject(new Error("power cut"));
      return Promise.resolve(result(caseId));
    };
    const run = { job, pass: 1, dir, runCase };
    await expect(runJob(run)).rejects.toThrow("power cut");
    expect((await jobState(dir, ID)).next).toBe("drive");

    broken = false;
    await runJob(run);
    await runJob(run);
    expect(ran).toEqual([job.cases[0], job.cases[1], job.cases[1], job.cases[2]]);
    expect(readResults(dir)).toHaveLength(3);
    expect((await jobState(dir, ID)).next).toBeUndefined();
    const counts = await readFile(join(nightPaths(dir).job(ID), "result.json"), "utf8");
    expect(JSON.parse(counts)).toEqual({ clean: 2, leak: 1, error: 0 });
    const ends = readCaseLines(dir).filter(({ event }) => event !== "start");
    expect(ends.map(({ number, event }) => `${number} ${event}`)).toEqual([
      "1 clean",
      "2 leak",
      "3 clean",
    ]);
  });

  it("keeps a later pass apart from the first", async () => {
    const runCase = (caseId: string) => Promise.resolve(result(caseId));
    await runJob({ job, pass: 1, dir, runCase });
    await runJob({ job, pass: 2, dir, runCase });
    expect(readResults(dir)).toHaveLength(6);
    expect((await jobState(dir, `${ID}~2`)).next).toBeUndefined();
  });

  it("fails when a case was saved under another id", async () => {
    const runCase = () => Promise.resolve(result(`${ID}.english.ta`));
    await expect(runJob({ job, pass: 1, dir, runCase })).rejects.toThrow("3 cases have no result");
  });
});
