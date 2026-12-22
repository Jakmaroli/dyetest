/** Pushes a fix branch and opens its draft pull request. It never merges or forces. */
import { execFileSync } from "node:child_process";
import { programOn } from "../core/paths.ts";
import { git } from "./worktree.ts";

const GH_MS = 120_000;

/** What gh needs, and nothing else of ours. */
const PASSED = ["HOME", "PATH", "USER", "GH_TOKEN", "GITHUB_TOKEN", "GH_CONFIG_DIR"];

export interface PullRequest {
  number: number;
  url: string;
}

export interface Publish {
  /** The repository or a worktree of it, holding `branch`. */
  tree: string;
  /** The target's remote, from target.yaml. */
  remote: string;
  branch: string;
  title: string;
  body: string;
  env: NodeJS.ProcessEnv;
}

function gh(env: NodeJS.ProcessEnv, ...args: string[]): string {
  const passed: NodeJS.ProcessEnv = { GH_PROMPT_DISABLED: "1" };
  for (const name of PASSED) passed[name] = env[name];
  return execFileSync(programOn("gh", env["PATH"]), args, {
    encoding: "utf8",
    env: passed,
    timeout: GH_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** `owner/name`, from the end of the remote's address. */
export function slugOf(remote: string): string {
  // Split into parts first: one pattern for the trailing slashes and `.git` backtracks.
  const [owner, name] = remote.split(/[/:]/).filter(Boolean).slice(-2);
  if (!owner || !name) throw new Error(`Not a repository address: ${remote}`);
  return `${owner}/${name.replace(/\.git$/, "")}`;
}

/** Pushes the branch if the remote does not have this commit. Git refuses a rewrite. */
function push({ tree, remote, branch }: Publish, commit: string): void {
  const ref = `refs/heads/${branch}`;
  const there = git(tree, "ls-remote", "--", remote, ref).split("\t")[0];
  if (there === commit) return;
  git(tree, "push", "--quiet", "--", remote, `${ref}:${ref}`);
}

interface Listed extends PullRequest {
  state: string;
  /** From a fork, so not ours even with the same branch name. */
  isCrossRepository?: boolean;
}

/** The branch's pull request, opened as a draft if it has none. */
function draft({ remote, branch, title, body, env }: Publish): PullRequest {
  const repo = ["--repo", slugOf(remote)];
  const fields = ["--json", "number,url,state,isCrossRepository"];
  const all = JSON.parse(
    gh(env, "pr", "list", ...repo, "--head", branch, "--state", "all", ...fields),
  ) as Listed[];
  const listed = all.filter(({ isCrossRepository }) => !isCrossRepository);
  const open = listed.find(({ state }) => state === "OPEN");
  if (open) return { number: open.number, url: open.url };
  const [closed] = listed;
  if (closed) throw new Error(`Its pull request was already closed or merged: ${closed.url}`);
  const text = ["--title", title, "--body", body];
  const url = gh(env, "pr", "create", ...repo, "--draft", "--head", branch, ...text).trim();
  const number = Number(/\/pull\/(\d+)$/.exec(url)?.[1]);
  if (!number) throw new Error(`gh gave no pull request address: ${url}`);
  return { number, url };
}

/** Safe to run again. Returns the commit pushed and its pull request. */
export function publish(request: Publish): { commit: string; pr: PullRequest } {
  const { tree, branch } = request;
  // Only our own branches, so main can never be the one pushed.
  if (!branch.startsWith("dyetest/")) throw new Error(`Not our branch: ${branch}`);
  const commit = git(tree, "rev-parse", "--verify", `refs/heads/${branch}`).trim();
  push(request, commit);
  return { commit, pr: draft(request) };
}
