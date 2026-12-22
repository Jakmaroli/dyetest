import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

/** Set in an app's environment, so we can tell it from another process with the same id. */
export const MARK = "DYETEST_APP";

const STOP_MS = 5000;

export interface SavedApp {
  pid: number;
  token: string;
  /** The process that started the app. */
  owner: number;
}

/** Synchronous, so nothing can happen between starting a process and saving its id. */
export function saveApp(path: string, app: SavedApp): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(app));
  renameSync(`${path}.tmp`, path);
}

/** Whether the process is alive and carries our mark. `proc` is absent on macOS. */
export function isOurs(pid: number, token: string, proc = "/proc"): boolean {
  const mark = `${MARK}=${token}`;
  try {
    if (existsSync(proc)) {
      return readFileSync(`${proc}/${pid}/environ`, "utf8").split("\0").includes(mark);
    }
    const shown = execFileSync("/bin/ps", ["eww", "-o", "command=", "-p", String(pid)]);
    return shown.toString().split(/\s+/).includes(mark);
  } catch {
    return false;
  }
}

export function alive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

export function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(pid, name);
  } catch {
    // It ended by itself between the check and the signal.
  }
}

/**
 * Stops the app a killed run left behind, if the saved process is still ours.
 * Returns its id when one was stopped.
 */
export async function stopLeftover(path: string): Promise<number | undefined> {
  if (!existsSync(path)) return undefined;
  const { pid, token, owner } = JSON.parse(readFileSync(path, "utf8")) as SavedApp;
  const ours = isOurs(pid, token);
  if (ours && owner !== process.pid && alive(owner)) {
    throw new Error(`Process ${owner} is still running this night. Stop it first.`);
  }
  if (ours) {
    signal(pid, "SIGTERM");
    const deadline = Date.now() + STOP_MS;
    while (isOurs(pid, token) && Date.now() < deadline) await sleep(50);
    if (isOurs(pid, token)) signal(pid, "SIGKILL");
  }
  rmSync(path, { force: true });
  return ours ? pid : undefined;
}
