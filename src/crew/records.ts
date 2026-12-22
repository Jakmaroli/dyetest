/** What a night saves in its folder, and how its case lines read. */
import { join } from "node:path";
import { readRecords } from "../core/ledger.ts";
import { readLog, type LogEntry } from "../core/log.ts";
import type { CaseResult } from "../core/types.ts";

export function nightPaths(dir: string) {
  return {
    log: join(dir, "night-shift.log"),
    plan: join(dir, "plan.json"),
    cases: join(dir, "cases.jsonl"),
    app: join(dir, "app.pid.json"),
    leaks: join(dir, "leaks.json"),
    fixes: join(dir, "fixes"),
    fix: (leak: string) => join(dir, "fixes", leak),
    job: (key: string) => join(dir, "jobs", key),
    checkpoint: (key: string) => join(dir, "jobs", key, "checkpoint.json"),
  };
}

/** Every finished case of the night. */
export function readResults(dir: string): CaseResult[] {
  return readRecords(nightPaths(dir).cases) as CaseResult[];
}

/** The job and pass a case belongs to, such as `boldidi.signup.none~2`. */
export function keyOf({ caseId, jobId }: CaseResult): string {
  const [, pass] = caseId.split("~");
  return pass ? `${jobId}~${pass}` : jobId;
}

/** A `[driver]` line: a case that started, or how one ended. */
export interface CaseLine {
  key: string;
  number: number;
  event: "start" | CaseResult["status"];
}

const CASE_LINE = /^job=(\S+) case=(\d+)\/\d+ (start|clean|leak|error)\b/;

export function caseLines(entries: LogEntry[]): CaseLine[] {
  return entries.flatMap(({ role, message }) => {
    const match = role === "driver" ? CASE_LINE.exec(message) : null;
    if (!match) return [];
    const [, key = "", number = "", event = ""] = match;
    return [{ key, number: Number(number), event: event as CaseLine["event"] }];
  });
}

export function readCaseLines(dir: string): CaseLine[] {
  return caseLines(readLog(nightPaths(dir).log));
}
