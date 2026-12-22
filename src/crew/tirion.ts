/** Starts Tirion through Omega's supervisor, with only the environment it needs. */
import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  createShellSubagentProfile,
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
} from "@future-agi/omega-core";
import { programOn } from "../core/paths.ts";

/** Tirion's own time limit, and ours a minute later in case it does not stop. */
const TIMEOUT_S = 900;
const TIMEOUT_MS = (TIMEOUT_S + 60) * 1000;

/** Nothing else: no Sonar, GitHub or model keys. */
const PASSED = ["HOME", "USER", "PATH"];

export interface TirionRun {
  leak: string;
  /** The worktree Tirion works in. */
  tree: string;
  /** The attempt's folder, with brief.md in it. */
  attempt: string;
  /** Where Omega keeps its record of the runs. */
  sessions: string;
  env: NodeJS.ProcessEnv;
}

interface ResultFile {
  exit_classification?: string;
  error?: unknown;
}

function command(tree: string, attempt: string): string[] {
  return [
    ...["--prompt", `@${join(attempt, "brief.md")}`, "--cd", tree, "--access", "workspace"],
    ...["--prompt-permission-mode", "allow-and-record", "--shell-sandbox", "best-effort"],
    ...["--timeout", String(TIMEOUT_S)],
    ...["--format", "result-json", "--result-file", join(attempt, "tirion-result.json")],
    "--no-memory-auto-save",
  ];
}

async function resultFile(path: string): Promise<ResultFile | undefined> {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(await readFile(path, "utf8")) as ResultFile;
  } catch {
    return undefined;
  }
}

export interface Outcome {
  /** Why there is nothing to judge. */
  stopped?: string;
  /** Tirion says it did not finish. What it changed still goes to the gate. */
  unfinished?: string;
  /** It stopped on a usage limit, so another run now would stop too. */
  limit?: boolean;
}

const LIMIT = /usage[ _-]?limit|rate[ _-]?limit|quota|\b429\b|credit balance/i;

/** Tirion's own verdict never proves or refuses a fix. It can only say the run broke. */
function outcome(code: number, result: ResultFile | undefined, stderr: string): Outcome {
  if (code === 0) return result ? {} : { stopped: "Tirion saved no result" };
  const kind = result?.exit_classification ?? "no result";
  const said = result?.error ? JSON.stringify(result.error) : stderr.trim().slice(-300);
  const why = `Tirion exited ${code} (${kind}): ${said.slice(0, 300)}`;
  if (kind === "incomplete") return { unfinished: why };
  return { stopped: why, limit: LIMIT.test(`${kind} ${said} ${stderr.slice(-600)}`) };
}

/**
 * Runs one attempt. A usage limit, a model outage or anything else that stops Tirion
 * comes back as the reason, never as an error that would stop the night.
 */
export async function runTirion(run: TirionRun): Promise<Outcome> {
  const { leak, tree, attempt, sessions } = run;
  const result = join(attempt, "tirion-result.json");
  await rm(result, { force: true });

  const env: Record<string, string> = {};
  for (const name of PASSED) {
    const value = run.env[name];
    if (value !== undefined) env[name] = value;
  }
  const sandbox = new LocalSandbox({ mode: "local", root: tree, env, timeoutMs: TIMEOUT_MS });
  const profile = createShellSubagentProfile({
    id: "tirion-fixer",
    name: "Tirion fixer",
    command: programOn("tirion", env["PATH"]),
    args: command(tree, attempt),
    env,
    timeoutMs: TIMEOUT_MS,
  });
  const supervisor = new SubagentSupervisor({ store: new FileSubagentSessionStore(sessions) });
  try {
    const task = `Fix leak ${leak}`;
    const { id } = await supervisor.start({ task, profile, sandbox, stdin: "" });
    const session = await supervisor.wait(id);
    const done = session.result;
    if (!done) return { stopped: `Tirion did not run: ${session.error ?? session.status}` };
    return outcome(done.exitCode, await resultFile(result), done.stderr);
  } finally {
    supervisor.dispose();
    await sandbox.dispose();
  }
}
