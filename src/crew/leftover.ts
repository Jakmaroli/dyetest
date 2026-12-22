/**
 * Stops a Tirion run that a killed night left working. It is ours only if its command
 * names both the worktree and a result file in this night's own folder.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { writeFileAtomic } from "../core/files.ts";
import { alive, signal } from "../drive/pids.ts";

const STOP_MS = 5000;

interface Running {
  pid: number;
  parent: number;
  command: string;
}

function running(): Running[] {
  const options = { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 } as const;
  return execFileSync("/bin/ps", ["-axww", "-o", "pid=,ppid=,command="], options)
    .split("\n")
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line);
      if (!match) return [];
      const [, pid, parent, command = ""] = match;
      return [{ pid: Number(pid), parent: Number(parent), command }];
    });
}

/** Our runs, and every process they started. */
function ours(all: Running[], tree: string, fixes: string): Running[] {
  const found = all.filter(
    ({ command }) =>
      command.includes(` --cd ${tree} `) && command.includes(`--result-file ${fixes}${sep}`),
  );
  for (const { pid } of found) {
    found.push(...all.filter((one) => one.parent === pid && !found.includes(one)));
  }
  return found;
}

/** Those of `wanted` still running as the same program. */
function still(wanted: Running[]): Running[] {
  const now = running();
  return wanted.filter((one) =>
    now.some(({ pid, command }) => pid === one.pid && command === one.command),
  );
}

const ownerFile = (fixes: string) => join(fixes, "owner.json");

/** Saved before Tirion starts, so a second night can tell that the first is alive. */
export const saveOwner = (fixes: string) =>
  writeFileAtomic(ownerFile(fixes), JSON.stringify({ owner: process.pid }));

/** Returns the ids of the processes stopped. */
export async function stopTirion(tree: string, fixes: string): Promise<number[]> {
  const found = ours(running(), tree, fixes);
  if (found.length === 0) return [];
  if (existsSync(ownerFile(fixes))) {
    const { owner } = JSON.parse(await readFile(ownerFile(fixes), "utf8")) as { owner: number };
    if (owner !== process.pid && alive(owner)) {
      throw new Error(`Process ${owner} is still fixing this night. Stop it first.`);
    }
  }
  for (const { pid } of found) signal(pid, "SIGTERM");
  const deadline = Date.now() + STOP_MS;
  while (still(found).length > 0 && Date.now() < deadline) await sleep(50);
  for (const { pid } of still(found)) signal(pid, "SIGKILL");
  return found.map(({ pid }) => pid);
}
