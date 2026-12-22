/** Git, for the fix worktrees. Nothing here touches the target's checkout. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { homedir } from "node:os";

const MAX_BYTES = 64 * 1024 * 1024;

/** The target's hooks run with these, so none of our secrets are here. */
function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of ["HOME", "PATH", "USER"]) env[name] = process.env[name];
  // A push that wants a password fails instead of waiting all night.
  env["GIT_TERMINAL_PROMPT"] = "0";
  return env;
}

export function git(dir: string, ...args: string[]): string {
  // By full path, so nothing else on PATH can stand in for it.
  return execFileSync("/usr/bin/git", ["-C", dir, "-c", "core.quotePath=false", ...args], {
    encoding: "utf8",
    env: gitEnv(),
    maxBuffer: MAX_BYTES,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export const head = (dir: string) => git(dir, "rev-parse", "HEAD").trim();

const real = (path: string): string =>
  existsSync(path) ? realpathSync(path) : join(real(dirname(path)), relative(dirname(path), path));

/** Where worktrees go: outside DyeTest and outside every target. */
export function treesRoot(env: NodeJS.ProcessEnv, repos: string[]): string {
  const root = real(resolve(env["DYETEST_WORKTREES"] ?? join(homedir(), ".dyetest", "worktrees")));
  for (const repo of repos) {
    const inside = relative(real(resolve(repo)), root);
    if (!inside.startsWith("..") && !isAbsolute(inside)) {
      throw new Error(`Worktrees cannot be inside ${repo}. Set DYETEST_WORKTREES elsewhere.`);
    }
  }
  return root;
}

/** A new worktree at `base` on our own branch, replacing what an earlier try left. */
export function freshWorktree(repo: string, path: string, branch: string, base: string): void {
  if (!branch.startsWith("dyetest/")) throw new Error(`Not our branch: ${branch}`);
  rmSync(path, { recursive: true, force: true });
  git(repo, "worktree", "prune");
  mkdirSync(dirname(path), { recursive: true });
  git(repo, "worktree", "add", "--quiet", "-B", branch, path, base);
}

/** A worktree on the branch as an earlier attempt left it, so a retry only adds commits. */
export function resumeWorktree(repo: string, path: string, branch: string, base: string): void {
  freshWorktree(repo, path, branch, builtOn(repo, branch, base) ? branch : base);
}

function builtOn(repo: string, branch: string, base: string): boolean {
  try {
    git(repo, "merge-base", "--is-ancestor", base, `refs/heads/${branch}`);
    return true;
  } catch {
    // No such branch yet, or one from other code.
    return false;
  }
}

/** Commits everything changed in the worktree, if anything was. */
export function commitAll(tree: string, message: string): void {
  git(tree, "add", "--all");
  if (git(tree, "status", "--porcelain").trim()) git(tree, "commit", "--quiet", "-m", message);
}

export interface Change {
  /** Git's letter: A, M or D. */
  status: string;
  path: string;
}

export function changes(tree: string, base: string): Change[] {
  return git(tree, "diff", "--name-status", "--no-renames", base, "HEAD")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [status = "", path = ""] = line.split("\t");
      return { status, path };
    });
}

export const patch = (tree: string, base: string, end = "HEAD") =>
  git(tree, "diff", "--no-renames", "--no-ext-diff", "--binary", base, end);

/** Merges each branch into the worktree. Returns those that clash, which stay out. */
export function mergeEach(tree: string, branches: string[]): string[] {
  return branches.filter((branch) => {
    try {
      git(tree, "merge", "--no-ff", "--no-edit", "--quiet", branch);
      return false;
    } catch (error) {
      // Without a merge in progress this was not a clash, so let it be heard.
      try {
        git(tree, "merge", "--abort");
      } catch {
        throw error;
      }
      return true;
    }
  });
}
