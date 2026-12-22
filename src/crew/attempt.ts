/** One attempt at one leak: worktree, brief, Tirion, commit, local gate. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { logEvent } from "../core/log.ts";
import type { CaseResult, Leak } from "../core/types.ts";
import type { TargetPack } from "../drive/target.ts";
import { writeBrief } from "./brief.ts";
import { gate, testCommand, type RunCase, type Verdict } from "./gate.ts";
import { saveOwner, stopTirion } from "./leftover.ts";
import { nightPaths } from "./records.ts";
import type { SonarOptions } from "./sonar.ts";
import { runTirion } from "./tirion.ts";
import { commitAll, patch, resumeWorktree } from "./worktree.ts";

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
  sonar?: SonarOptions;
}

/** An attempt's verdict, as gate.json keeps it. */
export interface Judged extends Verdict {
  /** 1 for the first attempt, then one more for each retry. */
  try?: number;
  /** Why no retry would help: a usage limit, or publishing itself did not work. */
  stop?: "limit" | "publish";
  commit?: string;
  pr?: string;
}

export const branchOf = (leak: Leak) => `dyetest/${leak.id}`;

export const fixLog = (context: FixContext, leak: Leak, message: string) =>
  logEvent(nightPaths(context.dir).log, "fix", `leak=${leak.id} ${message}`);

/** `refused` says why the attempt before this one was turned down. */
export async function localAttempt(
  context: FixContext,
  leak: Leak,
  folder: string,
  refused: string[],
): Promise<Judged> {
  const { dir, pack, repo, base, trees, results, env, runIn } = context;
  const { fixes } = nightPaths(dir);
  const tree = join(trees, leak.id);
  await mkdir(folder, { recursive: true });
  const stopped = await stopTirion(tree, fixes);
  if (stopped.length) fixLog(context, leak, `stopped left-over Tirion pid=${stopped.join(",")}`);
  resumeWorktree(repo, tree, branchOf(leak), base);

  const test = testCommand(pack, repo).join(" ");
  const brief = writeBrief(pack, leak, results, test, refused);
  await writeFile(join(folder, "brief.md"), brief);
  await saveOwner(fixes);
  const sessions = join(fixes, "subagents.json");
  const run = await runTirion({ leak: leak.id, tree, attempt: folder, sessions, env });
  // Committed even after a failure, so what it did is saved and can be read.
  commitAll(tree, `Fix data leak ${leak.id}`);
  await writeFile(join(folder, "diff.patch"), patch(tree, base));
  if (run.stopped) {
    const limit = run.limit ? { stop: "limit" as const } : {};
    return { pass: false, reasons: [run.stopped], casesRun: 0, ...limit };
  }

  const runFixed: RunCase = (caseId) => runIn(tree, caseId);
  const runOriginal: RunCase = (caseId) => runIn(repo, caseId);
  const input = { leak, pack, tree, base, results, runFixed, runOriginal, programDir: repo };
  const verdict = await gate(input);
  if (verdict.pass || !run.unfinished) return verdict;
  return { ...verdict, reasons: [run.unfinished, ...verdict.reasons] };
}
