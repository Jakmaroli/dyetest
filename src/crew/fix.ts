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
async function lastVerdict(dir: string): Promise<Judged | undefined> {
  for (let number = attempts(dir); number > 0; number--) {
    const found = await saved(dir, number, "gate.json");
    if (found) return found;
  }
  return undefined;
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
  if (interrupted && verdict && !retryable(verdict)) return { ...from(verdict), done: verdict };
  const last = await lastVerdict(dir);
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

/** Takes the leak to proven or needs-human and returns it. `save` keeps each state. */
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
  const state = verdict.pass ? "proven" : "needs-human";
  const fixed: Leak = { ...leak, state, reason: verdict.reasons.join("; ") };
  if (verdict.pass) delete fixed.reason;
  if (verdict.pr) fixed.pr = verdict.pr;
  await save(fixed);
  fixLog(context, leak, `${state}${fixed.reason ? `: ${fixed.reason.slice(0, 200)}` : ""}`);
  return fixed;
}
