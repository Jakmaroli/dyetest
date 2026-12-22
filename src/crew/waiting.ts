/**
 * Leaks waiting because Tirion hit a usage limit. `waiting` in leaks.json holds what it
 * said, so a restarted night still knows which leaks to take up again.
 */
import { logEvent } from "../core/log.ts";
import type { Leak } from "../core/types.ts";
import { nightPaths } from "./records.ts";
import { readLeaks, saveLeaks } from "./triage.ts";

const log = (dir: string, message: string) => logEvent(nightPaths(dir).log, "fix", message);

/**
 * Stops fixing for now. With `only`, one leak was being fixed by hand and the others
 * are left as they are. Otherwise every leak not yet decided waits with it.
 */
export async function pause(
  dir: string,
  leaks: Leak[],
  why: string,
  only: string | undefined,
): Promise<void> {
  if (only === undefined) {
    for (const [index, leak] of leaks.entries()) {
      const undecided = leak.state === "found" || leak.state === "fixing";
      if (undecided) leaks[index] = { ...leak, waiting: leak.waiting ?? why };
    }
    await saveLeaks(dir, leaks);
  }
  const waiting = leaks.filter((leak) => leak.waiting !== undefined).length;
  log(dir, `paused on a usage limit, leaks waiting=${waiting}`);
}

export async function anyWaiting(dir: string): Promise<boolean> {
  return Boolean((await readLeaks(dir))?.some((leak) => leak.waiting !== undefined));
}

const OVER = "Tirion hit a usage limit, and the night ended before it could be fixed";

/** The night is over, so what still waits is for a person. */
export async function giveUp(dir: string): Promise<void> {
  if (!(await anyWaiting(dir))) return;
  const leaks = ((await readLeaks(dir)) ?? []).map((leak): Leak => {
    const { waiting, ...rest } = leak;
    if (waiting === undefined) return leak;
    log(dir, `leak=${leak.id} needs-human: the night ended during a usage limit`);
    return { ...rest, state: "needs-human", reason: `${OVER}: ${waiting}` };
  });
  await saveLeaks(dir, leaks);
}

/** Says that fixing starts again, if any of these leaks was waiting. */
export function resumed(dir: string, wanted: Leak[]): void {
  const waiting = wanted.filter((leak) => leak.waiting !== undefined).length;
  if (waiting > 0) log(dir, `resumed after a usage limit, leaks waiting=${waiting}`);
}
