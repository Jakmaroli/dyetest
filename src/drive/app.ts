import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, openSync, rmSync } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { isAbsolute, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Place, Source } from "../core/types.ts";
import { MARK, saveApp } from "./pids.ts";
import type { TargetPack } from "./target.ts";

const STOP_MS = 5000;

export interface AppOptions {
  codeDir: string;
  /** Where a program named by a path inside the target is. Default: `codeDir`. */
  programDir?: string | undefined;
  caseDir: string;
  stubUrl: string;
  readyMs?: number;
  /** Where the app's process id is saved while it runs. */
  pidFile?: string | undefined;
}

export interface App {
  url: string;
  pid: number | undefined;
  stop(): Promise<void>;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  await new Promise((done) => server.close(done));
  if (!address || typeof address === "string") throw new Error("No free port");
  return address.port;
}

/** Only what the pack names, plus what any program needs. Our own secrets stay here. */
function environment(pack: TargetPack, values: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { LANG: "C.UTF-8" };
  for (const name of ["PATH", "HOME"]) env[name] = process.env[name];
  for (const [name, template] of Object.entries(pack.env)) {
    env[name] = template.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);
  }
  return env;
}

/** Starts the process with stdout and stderr written straight to files. */
function launch(pack: TargetPack, options: AppOptions, port: number): ChildProcess {
  const [program = "", ...args] = pack.command.map((part) => part.replace("{port}", String(port)));
  const values = { data: join(options.caseDir, "data"), stub: options.stubUrl };
  const out = openSync(join(options.caseDir, "log", "stdout.log"), "a");
  const err = openSync(join(options.caseDir, "log", "stderr.log"), "a");
  const token = randomUUID();
  try {
    // A program with a path is inside the target's folder. A bare name is found on PATH.
    const inside = program.includes("/") && !isAbsolute(program);
    const programs = options.programDir ?? options.codeDir;
    const child = spawn(inside ? join(programs, program) : program, args, {
      cwd: options.codeDir,
      env: { ...environment(pack, values), [MARK]: token },
      stdio: ["ignore", out, err],
    });
    if (options.pidFile && child.pid !== undefined) {
      saveApp(options.pidFile, { pid: child.pid, token, owner: process.pid });
    }
    return child;
  } finally {
    closeSync(out);
    closeSync(err);
  }
}

async function answers(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

/** Starts a fresh copy of the target on a free port and waits until it is ready. */
export async function startApp(pack: TargetPack, options: AppOptions): Promise<App> {
  await mkdir(join(options.caseDir, "data"), { recursive: true });
  await mkdir(join(options.caseDir, "log"), { recursive: true });
  const port = await freePort();
  const child = launch(pack, options, port);

  let ended = false;
  let failure = "";
  const exit = new Promise<void>((done) => {
    child.once("exit", () => done());
    child.once("error", (error) => {
      failure = `: ${error.message}`;
      done();
    });
  }).then(() => {
    ended = true;
  });
  const kill = () => child.kill("SIGKILL");
  process.once("exit", kill);

  const stop = async () => {
    if (!ended) child.kill("SIGTERM");
    const timer = setTimeout(kill, STOP_MS);
    await exit;
    clearTimeout(timer);
    process.removeListener("exit", kill);
    if (options.pidFile) rmSync(options.pidFile, { force: true });
  };

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + (options.readyMs ?? 30_000);
  while (!ended && Date.now() < deadline) {
    if (await answers(`${url}${pack.ready}`)) return { url, pid: child.pid, stop };
    await sleep(50);
  }
  const why = ended ? `stopped before it was ready${failure}` : "was not ready in time";
  await stop();
  throw new Error(`${pack.name} ${why}. See ${join(options.caseDir, "log")}`);
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort((a, b) => a.localeCompare(b));
}

/** Every file of a finished case, with the place it belongs to. */
export async function capture(pack: TargetPack, caseDir: string): Promise<Source[]> {
  const data = join(caseDir, "data");
  const database = join(data, pack.database);
  const sources: Source[] = [];
  for (const place of ["log", "outgoing", "response"] satisfies Place[]) {
    for (const path of await filesUnder(join(caseDir, place))) sources.push({ place, path });
  }
  for (const path of await filesUnder(data)) {
    sources.push({ place: path.startsWith(database) ? "database" : "files", path });
  }
  return sources;
}
