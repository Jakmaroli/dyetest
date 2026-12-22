/** Reads what a night saved. The report takes every number from here. */
import { existsSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { readLog, type LogEntry } from "../core/log.ts";
import type { CaseResult, Hit, Leak, Sign } from "../core/types.ts";
import type { Judged } from "./attempt.ts";
import { plainGroups, toLeak } from "./groups.ts";
import type { Plan } from "./plan.ts";
import { nightPaths, readResults } from "./records.ts";
import { readLeaks } from "./triage.ts";

export interface Attempt {
  number: number;
  /** Missing when the attempt stopped before it was judged. */
  verdict?: Judged;
  /** What Tirion estimated the model cost, in millionths of a dollar. */
  costMicros?: number;
}

export interface Saved {
  name: string;
  plan?: Plan;
  results: CaseResult[];
  leaks: Leak[];
  log: LogEntry[];
  /** By leak id, oldest first. */
  attempts: Map<string, Attempt[]>;
}

interface TirionUsage {
  usage?: { turn?: { estimated_usd_micros?: unknown } };
}

async function json<T>(path: string): Promise<T | undefined> {
  if (!existsSync(path)) return undefined;
  return JSON.parse(await readFile(path, "utf8")) as T;
}

async function attempt(folder: string, number: number): Promise<Attempt> {
  const verdict = await json<Judged>(join(folder, "gate.json"));
  // A killed Tirion can leave half a result file. It then reported no cost.
  const result = await json<TirionUsage>(join(folder, "tirion-result.json")).catch(() => undefined);
  const cost = result?.usage?.turn?.estimated_usd_micros;
  return {
    number,
    ...(verdict ? { verdict } : {}),
    ...(typeof cost === "number" ? { costMicros: cost } : {}),
  };
}

async function attemptsOf(folder: string): Promise<Attempt[]> {
  if (!existsSync(folder)) return [];
  const numbers = readdirSync(folder)
    .flatMap((name) => (name.startsWith("attempt-") ? [Number(name.slice(8))] : []))
    .sort((a, b) => a - b);
  return Promise.all(numbers.map((n) => attempt(join(folder, `attempt-${n}`), n)));
}

export const matches = (signs: Sign[], target: string, result: CaseResult, hit: Hit) => {
  const [name, , failure] = result.jobId.split(".");
  return (
    name === target &&
    signs.some((s) => s.failure === failure && s.place === hit.place && s.where === hit.where)
  );
};

/** Leaks in the cases that no saved leak covers: not grouped yet, or new in a later pass. */
function ungrouped(night: string, leaks: Leak[], results: CaseResult[]): Leak[] {
  const rest = results.map((result) => ({
    ...result,
    hits: result.hits.filter(
      (hit) => !leaks.some((leak) => matches(leak.signs, leak.target, result, hit)),
    ),
  }));
  return plainGroups(rest).map((group) => toLeak(night, [group]));
}

export async function readSaved(dir: string): Promise<Saved> {
  const paths = nightPaths(dir);
  if (!existsSync(paths.log)) throw new Error(`No night in ${dir}`);
  const name = basename(dir);
  const results = readResults(dir);
  const grouped = (await readLeaks(dir)) ?? [];
  const leaks = [...grouped, ...ungrouped(name, grouped, results)];
  const attempts = new Map<string, Attempt[]>();
  for (const { id } of leaks) attempts.set(id, await attemptsOf(paths.fix(id)));
  const plan = await json<Plan>(paths.plan);
  return { name, results, leaks, attempts, log: readLog(paths.log), ...(plan ? { plan } : {}) };
}
