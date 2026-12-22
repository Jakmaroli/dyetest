/** The fix loop for one leak: attempt, publish, and two retries. Safe to run again. */
import { existsSync, readdirSync } from "node:fs";
import { copyFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "../core/files.ts";
import type { Leak } from "../core/types.ts";
import { accept, publishes } from "./accept.ts";
import { fixLog, localAttempt, type FixContext, type Judged } from "./attempt.ts";
import { nightPaths } from "./records.ts";

export { branchOf, type FixContext } from "./attempt.ts";

const SAVED = ["brief.md", "tirion-result.json", "diff.patch", "gate.json"];
/** The first attempt and two retries. */
const TRIES = 3;

const attempts = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith("attempt-")).length : 0;

async function saved(dir: string, number: number, file: string): Promise<Judged | undefined> {
  const path = join(dir, `attempt-${number}`, file);
  if (!existsSync(path)) return undefined;
  return JSON.parse(await readFile(path, "utf8")) as Judged;
}

/** The last verdict of an earlier attempt, if there is one. */
async function lastVerdict(
  dir: string,
  wanted: (verdict: Judged) => boolean = () => true,
): Promise<Judged | undefined> {
  for (let number = attempts(dir); number > 0; number--) {
    const found = await saved(dir, number, "gate.json");
    if (found && wanted(found)) return found;
  }
  return undefined;
}

/** A run cut off by a usage limit judged nothing, so its try is made again. */
async function afterLimit(dir: string, stopped: Judged): Promise<Next> {
  const before = await lastVerdict(dir, ({ stop }) => stop !== "limit");
  const refused = before && !before.pass ? before.reasons : [];
  return { try: stopped.try ?? 1, refused };
}

const retryable = (verdict: Judged) =>
  !verdict.pass && !verdict.stop && (verdict.try ?? 1) < TRIES;

interface Next {
  try: number;
  refused: string[];
  /** A fix that passed the local gate and only needs publishing. */
  publish?: Judged;
  /** An attempt that finished just before the process was stopped. */
  done?: Judged;
}

/** Where to go on from, given what an earlier run saved. */
async function startingPoint(context: FixContext, leak: Leak): Promise<Next> {
  const dir = nightPaths(context.dir).fix(leak.id);
  const number = attempts(dir);
  const verdict = await saved(dir, number, "gate.json");
  const local = await saved(dir, number, "local.json");
  const from = (found: Judged) => ({ try: found.try ?? 1, refused: [] });
  if (verdict?.pass && !verdict.pr && publishes(context.pack)) {
    return { ...from(verdict), publish: verdict };
  }
  const interrupted = leak.state === "fixing";
  if (local?.pass && (interrupted ? !verdict : verdict?.stop === "publish")) {
    return { ...from(local), publish: local };
  }
  const last = await lastVerdict(dir);
  if (last?.stop === "limit") return afterLimit(dir, last);
  if (interrupted && verdict && !retryable(verdict)) return { ...from(verdict), done: verdict };
  const refused = last && !last.pass ? last.reasons : [];
  const goingOn = interrupted && last && retryable(last);
  return { try: goingOn ? (last.try ?? 1) + 1 : 1, refused };
}

async function attempt(context: FixContext, leak: Leak, next: Next): Promise<Judged> {
  const dir = nightPaths(context.dir).fix(leak.id);
  const number = next.publish ? attempts(dir) : attempts(dir) + 1;
  const folder = join(dir, `attempt-${number}`);
  fixLog(context, leak, `attempt=${number} try=${next.try} started`);
  let verdict = next.publish;
  if (!verdict) {
    try {
      verdict = await localAttempt(context, leak, folder, next.refused);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      verdict = { pass: false, reasons: [`The fix could not be made: ${why}`], casesRun: 0 };
    }
  }
  const local: Judged = { ...verdict, try: next.try };
  const judged = local.pass ? await accept(context, leak, folder, local) : local;
  await writeFileAtomic(join(folder, "gate.json"), JSON.stringify(judged, null, 2));
  return judged;
}

/** The files of the latest attempt, where the report looks for them. */
async function latest(dir: string): Promise<void> {
  for (const name of SAVED) {
    const from = join(dir, `attempt-${attempts(dir)}`, name);
    if (existsSync(from)) await copyFile(from, join(dir, name));
  }
}

/** The leak as the last verdict leaves it. A usage limit decides nothing about it. */
function decided(leak: Leak, verdict: Judged): Leak {
  const fixed: Leak = { ...leak };
  delete fixed.reason;
  delete fixed.waiting;
  if (verdict.pr) fixed.pr = verdict.pr;
  const why = verdict.reasons.join("; ");
  if (verdict.stop === "limit") return { ...fixed, state: "found", waiting: why };
  if (verdict.pass) return { ...fixed, state: "proven" };
  return { ...fixed, state: "needs-human", reason: why };
}

/**
 * Takes the leak to proven or needs-human and returns it, or leaves it found and waiting
 * after a usage limit. `save` keeps each state.
 */
export async function fixLeak(
  context: FixContext,
  leak: Leak,
  save: (leak: Leak) => Promise<void>,
): Promise<Leak> {
  let next = await startingPoint(context, leak);
  let verdict = next.done;
  while (!verdict) {
    await save({ ...leak, state: "fixing" });
    const judged = await attempt(context, leak, next);
    if (retryable(judged)) next = { try: next.try + 1, refused: judged.reasons };
    else verdict = judged;
  }
  await latest(nightPaths(context.dir).fix(leak.id));
  const fixed = decided(leak, verdict);
  await save(fixed);
  const why = fixed.waiting ?? fixed.reason;
  const state = fixed.waiting === undefined ? fixed.state : "waiting";
  fixLog(context, leak, `${state}${why ? `: ${why.slice(0, 200)}` : ""}`);
  return fixed;
}
