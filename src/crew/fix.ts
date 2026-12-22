/** One attempt at one leak: worktree, brief, Tirion, commit, gate. Safe to run again. */
import { existsSync, readdirSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "../core/files.ts";
import { logEvent } from "../core/log.ts";
import type { CaseResult, Leak } from "../core/types.ts";
import type { TargetPack } from "../drive/target.ts";
import { writeBrief } from "./brief.ts";
import { gate, testCommand, type RunCase, type Verdict } from "./gate.ts";
import { nightPaths } from "./records.ts";
import { runTirion } from "./tirion.ts";
import { commitAll, freshWorktree, patch } from "./worktree.ts";

const SAVED = ["brief.md", "tirion-result.json", "diff.patch", "gate.json"];

export interface FixContext {
  /** The night's folder. */
  dir: string;
  pack: TargetPack;
  /** The target's own checkout. */
  repo: string;
  base: string;
  /** Where this night's worktrees go. */
  trees: string;
  results: CaseResult[];
  env: NodeJS.ProcessEnv;
  /** Runs a case on the code in `codeDir`. */
  runIn: (codeDir: string, caseId: string) => Promise<CaseResult>;
}

export const branchOf = (leak: Leak) => `dyetest/${leak.id}`;

const attempts = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((name) => name.startsWith("attempt-")).length : 0;

/** The verdict of an attempt that finished just before the process was stopped. */
async function savedVerdict(context: FixContext, leak: Leak): Promise<Verdict | undefined> {
  const dir = nightPaths(context.dir).fix(leak.id);
  const path = join(dir, `attempt-${attempts(dir)}`, "gate.json");
  if (leak.state !== "fixing" || !existsSync(path)) return undefined;
  return JSON.parse(await readFile(path, "utf8")) as Verdict;
}

async function attempt(context: FixContext, leak: Leak, number: number): Promise<Verdict> {
  const { dir, pack, repo, base, trees, results, env, runIn } = context;
  const folder = join(nightPaths(dir).fix(leak.id), `attempt-${number}`);
  const tree = join(trees, leak.id);
  await mkdir(folder, { recursive: true });
  freshWorktree(repo, tree, branchOf(leak), base);

  const test = testCommand(pack, repo).join(" ");
  await writeFile(join(folder, "brief.md"), writeBrief(pack, leak, results, test));
  const sessions = join(nightPaths(dir).fixes, "subagents.json");
  const run = { leak: leak.id, tree, attempt: folder, sessions, env };
  const { stopped, unfinished } = await runTirion(run);
  // Committed even after a failure, so what it did is saved and can be read.
  commitAll(tree, `Fix data leak ${leak.id}`);
  await writeFile(join(folder, "diff.patch"), patch(tree, base));
  if (stopped) return { pass: false, reasons: [stopped], casesRun: 0 };

  const runFixed: RunCase = (caseId) => runIn(tree, caseId);
  const runOriginal: RunCase = (caseId) => runIn(repo, caseId);
  const input = { leak, pack, tree, base, results, runFixed, runOriginal, programDir: repo };
  const verdict = await gate(input);
  if (verdict.pass || !unfinished) return verdict;
  return { ...verdict, reasons: [unfinished, ...verdict.reasons] };
}

/** The files of the latest attempt, where the report looks for them. */
async function publish(dir: string, number: number): Promise<void> {
  for (const name of SAVED) {
    const from = join(dir, `attempt-${number}`, name);
    if (existsSync(from)) await copyFile(from, join(dir, name));
  }
}

/** Makes one attempt and returns the leak with its new state. `save` keeps it. */
export async function fixLeak(
  context: FixContext,
  leak: Leak,
  save: (leak: Leak) => Promise<void>,
): Promise<Leak> {
  const log = (message: string) =>
    logEvent(nightPaths(context.dir).log, "fix", `leak=${leak.id} ${message}`);
  const folder = nightPaths(context.dir).fix(leak.id);
  let verdict = await savedVerdict(context, leak);
  const number = verdict ? attempts(folder) : attempts(folder) + 1;
  if (!verdict) {
    await save({ ...leak, state: "fixing" });
    log(`attempt=${number} started`);
    try {
      verdict = await attempt(context, leak, number);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      verdict = { pass: false, reasons: [`The fix could not be made: ${why}`], casesRun: 0 };
    }
    const path = join(folder, `attempt-${number}`, "gate.json");
    await writeFileAtomic(path, JSON.stringify(verdict, null, 2));
  }
  await publish(folder, number);
  const state = verdict.pass ? "proven" : "needs-human";
  const fixed: Leak = { ...leak, state, reason: verdict.reasons.join("; ") };
  if (verdict.pass) delete fixed.reason;
  await save(fixed);
  log(`${fixed.state}${fixed.reason ? `: ${fixed.reason.slice(0, 200)}` : ""}`);
  return fixed;
}
