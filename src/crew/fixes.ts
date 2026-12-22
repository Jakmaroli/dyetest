/** The fixes of a night: triage, one leak after another, then the proven ones together. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ModelProvider } from "@future-agi/omega-core";
import { writeFileAtomic } from "../core/files.ts";
import { logEvent } from "../core/log.ts";
import type { CaseResult, Leak } from "../core/types.ts";
import { runCase, type CaseOptions } from "../drive/case.ts";
import { loadTarget, ROOT, type TargetPack } from "../drive/target.ts";
import { publishes } from "./accept.ts";
import { branchOf, fixLeak, type FixContext } from "./fix.ts";
import { nightPaths, readResults } from "./records.ts";
import type { SonarOptions } from "./sonar.ts";
import { saveLeaks, triage } from "./triage.ts";
import { pause, resumed } from "./waiting.ts";
import { freshWorktree, head, mergeEach, treesRoot } from "./worktree.ts";

export interface FixOptions {
  name: string;
  runsDir: string;
  workDir: string;
  env: NodeJS.ProcessEnv;
  load?: (name: string) => Promise<TargetPack>;
  runCase?: (pack: TargetPack, caseId: string, options: CaseOptions) => Promise<CaseResult>;
  provider?: () => ModelProvider;
  /** Where SonarQube is and how long to wait for it. */
  sonar?: SonarOptions;
}

interface Target {
  pack: TargetPack;
  repo: string;
  base: string;
}

/** The commit each target was at when its first fix began, kept for restarts. */
async function targetsOf(options: FixOptions, dir: string, names: string[]) {
  const path = join(nightPaths(dir).fixes, "base.json");
  const bases = existsSync(path)
    ? (JSON.parse(await readFile(path, "utf8")) as Record<string, string>)
    : {};
  const targets = new Map<string, Target>();
  for (const name of names) {
    const pack = await (options.load ?? loadTarget)(name);
    const repo = options.env[pack.codeDirEnv];
    if (!repo || !existsSync(repo)) throw new Error(`Set ${pack.codeDirEnv} to ${name}'s code`);
    bases[name] ??= head(repo);
    targets.set(name, { pack, repo, base: bases[name] });
  }
  await writeFileAtomic(path, JSON.stringify(bases, null, 2));
  return targets;
}

function contextFor(options: FixOptions, dir: string, target: Target): FixContext {
  const { name, env, workDir } = options;
  const { pack, repo, base } = target;
  const trees = join(treesRoot(env, [ROOT, repo]), name);
  const pidFile = nightPaths(dir).app;
  const runIn: FixContext["runIn"] = (codeDir, caseId) => {
    // Each copy of the code gets its own case folders.
    const where = codeDir === repo ? "before" : "after";
    const cases = { codeDir, programDir: repo, workDir: join(workDir, name, where), pidFile };
    return (options.runCase ?? runCase)(pack, caseId, cases);
  };
  const sonar = options.sonar ? { sonar: options.sonar } : {};
  return { dir, pack, repo, base, trees, results: readResults(dir), env, runIn, ...sonar };
}

/** A local branch with every proven fix that merges. A clashing one stays on its own. */
function combine(context: FixContext, night: string, leaks: Leak[]): string | undefined {
  const proven = leaks.filter((l) => l.target === context.pack.name && l.state === "proven");
  if (proven.length === 0) return undefined;
  const tree = join(context.trees, "combined");
  freshWorktree(context.repo, tree, `dyetest/${night}-combined`, context.base);
  for (const branch of mergeEach(tree, proven.map(branchOf))) {
    const message = `${branch} clashes with another fix and is not in the combined branch`;
    logEvent(nightPaths(context.dir).log, "fix", message);
  }
  return tree;
}

export interface Fixed {
  leaks: Leak[];
  /** For each target with a proven fix, the code with those fixes in. */
  codeDirs: Record<string, string>;
}

/**
 * Triage, then a fix for each leak not yet decided. With `only`, that leak is taken up
 * again unless it is proven and, where the target publishes, has its pull request.
 */
export async function runFixes(options: FixOptions, only?: string): Promise<Fixed> {
  const dir = resolve(options.runsDir, options.name);
  if (!existsSync(nightPaths(dir).cases)) throw new Error(`No night has saved cases in ${dir}`);
  const { name, env, provider } = options;
  const leaks = await triage({ name, dir, env, ...(provider ? { provider } : {}) });
  if (only !== undefined && !leaks.some(({ id }) => id === only)) {
    throw new Error(`No leak ${only}. The leaks are: ${leaks.map(({ id }) => id).join(", ")}`);
  }
  const targets = await targetsOf(options, dir, [...new Set(leaks.map((l) => l.target))]);
  const wanted = (leak: Leak) => {
    if (only === undefined) return leak.state === "found" || leak.state === "fixing";
    const target = targets.get(leak.target);
    const published = leak.pr !== undefined || !(target && publishes(target.pack));
    return leak.id === only && !(leak.state === "proven" && published);
  };
  resumed(dir, leaks.filter(wanted));
  for (const [index, leak] of leaks.entries()) {
    const target = targets.get(leak.target);
    if (!target || !wanted(leak)) continue;
    const fixed = await fixLeak(contextFor(options, dir, target), leak, async (changed) => {
      leaks[index] = changed;
      await saveLeaks(dir, leaks);
    });
    // Another run now would stop on the same limit.
    if (fixed.waiting !== undefined) {
      await pause(dir, leaks, fixed.waiting, only);
      break;
    }
  }
  const codeDirs: Record<string, string> = {};
  if (only === undefined) {
    for (const [targetName, target] of targets) {
      const tree = combine(contextFor(options, dir, target), name, leaks);
      if (tree) codeDirs[targetName] = tree;
    }
  }
  return { leaks, codeDirs };
}
