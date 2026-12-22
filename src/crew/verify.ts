/** Checks that a night's log is the log of a night that really ran. */
import { readLog, type LogEntry } from "../core/log.ts";
import { caseLines, keyOf, nightPaths, readResults } from "./records.ts";

const GAP_MS = 180_000;
const HOUR_MS = 3_600_000;

const isStart = ({ role, message }: LogEntry) => role === "night" && message.startsWith("start ");
const at = ({ time }: LogEntry) => Date.parse(time);

/** Times only go forward, with no long silence. Downtime before a restart is not a gap. */
function timeProblems(entries: LogEntry[]): string[] {
  return entries.flatMap((entry, index) => {
    if (Number.isNaN(at(entry))) return [`Line ${index + 1} has no valid time`];
    const before = entries[index - 1];
    if (!before) return [];
    const step = at(entry) - at(before);
    if (step < 0) return [`Time goes backwards at line ${index + 1}`];
    if (step > GAP_MS && !isStart(entry)) {
      return [`Nothing was logged for ${Math.round(step / 1000)}s before line ${index + 1}`];
    }
    return [];
  });
}

/** The hours count from the last start. */
function lengthProblems(entries: LogEntry[], hours: number): string[] {
  const start = entries.findLast(isStart);
  const end = entries.at(-1);
  if (!start || !end) return ["The log has no start line"];
  const ran = (at(end) - at(start)) / HOUR_MS;
  if (ran >= hours) return [];
  return [`Ran ${ran.toFixed(2)} hours since the last start, not ${hours}`];
}

function tally(names: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return counts;
}

/** Each saved case has one log line with its job and status, and each line a saved case. */
function countProblems(dir: string, entries: LogEntry[]): string[] {
  const results = readResults(dir);
  const ends = caseLines(entries).filter(({ event }) => event !== "start");
  const twice = [...tally(results.map(({ caseId }) => caseId))]
    .filter(([, count]) => count > 1)
    .map(([caseId]) => `${caseId} is saved twice`);
  const repeated = [...tally(ends.map(({ key, number }) => `${key} case ${number}`))]
    .filter(([, count]) => count > 1)
    .map(([name]) => `${name} is logged twice`);

  const saved = tally(results.map((result) => `${keyOf(result)} ${result.status}`));
  const logged = tally(ends.map(({ key, event }) => `${key} ${event}`));
  const names = [...new Set([...saved.keys(), ...logged.keys()])].sort((a, b) =>
    a.localeCompare(b),
  );
  const wrong = names
    .filter((name) => saved.get(name) !== logged.get(name))
    .map((name) => `${name}: ${saved.get(name) ?? 0} saved, ${logged.get(name) ?? 0} logged`);
  return [...twice, ...repeated, ...wrong];
}

/** What is wrong with the night in `dir`. An empty list means it passed. */
export function verifyLog(dir: string, hours: number): string[] {
  let entries: LogEntry[];
  try {
    entries = readLog(nightPaths(dir).log);
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
  return [
    ...timeProblems(entries),
    ...lengthProblems(entries, hours),
    ...countProblems(dir, entries),
  ];
}
