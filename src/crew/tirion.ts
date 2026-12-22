/** Starts Tirion through Omega's supervisor, with only the environment it needs. */
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createShellSubagentProfile,
  FileSubagentSessionStore,
  LocalSandbox,
  SubagentSupervisor,
} from "@future-agi/omega-core";

/** Tirion's own time limit, and ours a minute later in case it does not stop. */
const TIMEOUT_S = 900;
const TIMEOUT_MS = (TIMEOUT_S + 60) * 1000;

/** Nothing else: no Sonar, GitHub or model keys. */
const PASSED = ["HOME", "USER", "PATH"];

const SCHEMA = {
  type: "object",
  required: ["summary", "testAdded"],
  additionalProperties: false,
  properties: { summary: { type: "string" }, testAdded: { type: "string" } },
};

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
    ...["--output-schema", `@${join(attempt, "fix-result.schema.json")}`],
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

/** Why the run cannot be used, or nothing if it finished. */
function failure(code: number, result: ResultFile | undefined, stderr: string): string | undefined {
  if (code === 0 && result) return undefined;
  if (code === 0) return "Tirion saved no result";
  const kind = result?.exit_classification ?? "no result";
  const said = result?.error ? JSON.stringify(result.error) : stderr.trim().slice(-300);
  return `Tirion exited ${code} (${kind}): ${said.slice(0, 300)}`;
}

/**
 * Runs one attempt. A usage limit, a model outage or anything else that stops Tirion
 * comes back as the reason, never as an error that would stop the night.
 */
export async function runTirion(run: TirionRun): Promise<string | undefined> {
  const { leak, tree, attempt, sessions } = run;
  const result = join(attempt, "tirion-result.json");
  await rm(result, { force: true });
  await writeFile(join(attempt, "fix-result.schema.json"), JSON.stringify(SCHEMA));

  const env: Record<string, string> = {};
  for (const name of PASSED) {
    const value = run.env[name];
    if (value !== undefined) env[name] = value;
  }
  const sandbox = new LocalSandbox({ mode: "local", root: tree, env, timeoutMs: TIMEOUT_MS });
  const profile = createShellSubagentProfile({
    id: "tirion-fixer",
    name: "Tirion fixer",
    command: "tirion",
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
    if (!done) return `Tirion did not run: ${session.error ?? session.status}`;
    return failure(done.exitCode, await resultFile(result), done.stderr);
  } finally {
    supervisor.dispose();
    await sandbox.dispose();
  }
}
