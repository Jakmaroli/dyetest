import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendLine, appendRecord } from "../../src/core/ledger.ts";
import { logEvent } from "../../src/core/log.ts";
import { nightPaths } from "../../src/crew/records.ts";
import { verifyLog } from "../../src/crew/verify.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dyetest-verify-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const START = Date.parse("2026-01-01T00:00:00Z");
type Line = [seconds: number, role: string, message: string];

function write(lines: Line[]) {
  for (const [seconds, role, message] of lines) {
    logEvent(nightPaths(dir).log, role, message, new Date(START + seconds * 1000));
  }
}

function save(language: string, status = "clean", pass = "") {
  const jobId = "boldidi.signup.none";
  appendRecord(nightPaths(dir).cases, {
    caseId: `${jobId}.english.${language}${pass}`,
    jobId,
    status,
  });
}

const KEY = "job=boldidi.signup.none";
const good: Line[] = [
  [0, "night", "start hours=0.1 cases already done=0"],
  [1, "driver", `${KEY} case=1/2 start`],
  [2, "driver", `${KEY} case=1/2 clean 0.8s`],
  [180, "night", "alive cases done=1 jobs left=1"],
  [360, "driver", `${KEY} case=2/2 leak 0.8s`],
];

function nightWith(lines: Line[] = good) {
  write(lines);
  save("en");
  save("hi", "leak");
  return verifyLog(dir, 0.1);
}

describe("verifyLog", () => {
  it("passes a night that is long enough, steady and counted right", () => {
    expect(nightWith()).toEqual([]);
  });

  it("finds a gap of more than three minutes", () => {
    const lines = good.map(([s, role, m]): Line => [s === 360 ? 361 : s, role, m]);
    expect(nightWith(lines)).toEqual(["Nothing was logged for 181s before line 5"]);
  });

  it("finds time going backwards", () => {
    const lines = good.map(([s, role, m]): Line => [s === 2 ? 0 : s, role, m]);
    expect(nightWith(lines)).toEqual(["Time goes backwards at line 3"]);
  });

  it("finds a night that was too short", () => {
    nightWith();
    expect(verifyLog(dir, 6)).toEqual(["Ran 0.10 hours since the last start, not 6"]);
  });

  it("counts the hours from the restart, and downtime is not a gap", () => {
    const restart: Line = [9000, "night", "start hours=0.1 cases already done=2 (restart)"];
    expect(nightWith([...good, restart])).toEqual([
      "Ran 0.00 hours since the last start, not 0.1",
    ]);
  });

  it("finds wrong counts: a case with no line, and a line with no case", () => {
    nightWith();
    save("kn");
    save("en", "clean", "~2");
    write([[361, "driver", `${KEY}~3 case=1/2 error 0.8s`]]);
    expect(verifyLog(dir, 0.1)).toEqual([
      "boldidi.signup.none clean: 2 saved, 1 logged",
      "boldidi.signup.none~2 clean: 1 saved, 0 logged",
      "boldidi.signup.none~3 error: 0 saved, 1 logged",
    ]);
  });

  it("finds a case saved and logged twice", () => {
    nightWith();
    save("en");
    write([[361, "driver", `${KEY} case=1/2 clean 0.8s`]]);
    expect(verifyLog(dir, 0.1)).toEqual([
      "boldidi.signup.none.english.en is saved twice",
      "boldidi.signup.none case 1 is logged twice",
    ]);
  });

  it("reports a damaged line, a bad time and an empty log", () => {
    expect(verifyLog(dir, 0)).toEqual(["The log has no start line"]);
    appendLine(nightPaths(dir).log, "soon pid=1 [night] alive");
    expect(verifyLog(dir, 0)).toContain("Line 1 has no valid time");
    appendLine(nightPaths(dir).log, "rubbish");
    expect(verifyLog(dir, 0)).toEqual(["Damaged log line: rubbish"]);
  });
});
