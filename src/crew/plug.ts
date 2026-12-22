/** Pulls the plug on a real night: kill -9, start it again, and count what was repeated. */
import type { ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { readLines } from "../core/ledger.ts";
import { readLog, type LogEntry } from "../core/log.ts";
import { passId, type Plan } from "./plan.ts";
import { caseLines, nightPaths, readResults } from "./records.ts";

export interface PlugOptions {
  /** The night's folder. */
  dir: string;
  /** Starts the night, as one process of its own. */
  start: () => ChildProcess;
  /** Kill once this many cases are saved. */
  killAt: number;
  timeoutMs?: number;
}

/** What happened around the kill. */
export interface Evidence {
  plan: Plan;
  /** The log as it was when the night was killed, and what the restart added. */
  before: LogEntry[];
  after: LogEntry[];
  savedBefore: string[];
  savedAfter: string[];
  /** Cases that could not finish. */
  errors: number;
  /** The exit code of the restarted night. */
  exitCode: number | null;
}

export interface Verdict {
  rows: [label: string, count: number][];
  problems: string[];
}

/** The case ids the log says were started. */
function started(plan: Plan, entries: LogEntry[]): string[] {
  return caseLines(entries)
    .filter(({ event }) => event === "start")
    .map(({ key, number }) => {
      const [id, pass = "1"] = key.split("~");
      const caseId = plan.jobs.find((job) => job.id === id)?.cases[number - 1];
      return caseId ? passId(caseId, Number(pass)) : `${key} case ${number}`;
    });
}

export function judge(evidence: Evidence): Verdict {
  const { plan, before, after, savedBefore, savedAfter, errors, exitCode } = evidence;
  const first = new Set(started(plan, before));
  const second = started(plan, after);
  const repeated = second.filter((caseId) => first.has(caseId));
  const ranAgain = savedBefore.filter((caseId) => second.includes(caseId));
  const savedTwice = savedAfter.filter((caseId, index) => savedAfter.indexOf(caseId) !== index);
  const twice = new Set([...ranAgain, ...savedTwice]).size;
  const planned = plan.jobs.reduce((total, job) => total + job.cases.length, 0);
  const saved = new Set(savedAfter).size;

  const problems = [
    ...(twice > 0 ? [`${twice} finished cases ran twice`] : []),
    ...(repeated.length > 1 ? [`${repeated.length} cases were started twice`] : []),
    ...(saved === planned ? [] : [`${saved} of ${planned} cases have a result`]),
    // A night that cannot run its cases proves nothing about resuming them.
    ...(errors > 0 ? [`${errors} cases ended in an error`] : []),
    ...(exitCode === 0 ? [] : [`The restarted night exited with ${String(exitCode)}`]),
  ];
  const rows: Verdict["rows"] = [
    ["cases saved before the kill", savedBefore.length],
    ["skipped after the restart", savedBefore.length - ranAgain.length],
    ["run after the restart", second.length],
    ["repeated (in progress at the kill)", repeated.length],
    ["finished cases run twice", twice],
  ];
  return { rows, problems };
}

function ended(child: ChildProcess): Promise<number | null> {
  return new Promise((done, failed) => {
    if (child.exitCode !== null || child.signalCode !== null) return done(child.exitCode);
    child.once("exit", (code) => done(code));
    child.once("error", failed);
  });
}

/** Waits until enough cases are saved, then kills the night with no warning. */
async function killWhenSaved({ dir, start, killAt, timeoutMs = 600_000 }: PlugOptions) {
  const child = start();
  const gone = ended(child);
  const deadline = Date.now() + timeoutMs;
  const saved = () => readLines(nightPaths(dir).cases).length;
  while (saved() < killAt) {
    if (child.exitCode !== null || Date.now() > deadline) {
      child.kill("SIGKILL");
      throw new Error(`The night saved ${saved()} cases and stopped before ${killAt}`);
    }
    await sleep(20);
  }
  child.kill("SIGKILL");
  await gone;
  if (child.signalCode !== "SIGKILL") throw new Error("The night ended before it was killed");
}

export async function plugTest(options: PlugOptions): Promise<Verdict> {
  const paths = nightPaths(options.dir);
  await killWhenSaved(options);
  const before = readLog(paths.log);
  const savedBefore = readResults(options.dir).map(({ caseId }) => caseId);
  const exitCode = await ended(options.start());
  const results = readResults(options.dir);
  return judge({
    plan: JSON.parse(await readFile(paths.plan, "utf8")) as Plan,
    before,
    after: readLog(paths.log).slice(before.length),
    savedBefore,
    savedAfter: results.map(({ caseId }) => caseId),
    errors: results.filter(({ status }) => status === "error").length,
    exitCode,
  });
}
