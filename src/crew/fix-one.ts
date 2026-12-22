/** `npm run fix-one`: one attempt at one leak of a saved night. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { stopLeftover } from "../drive/pids.ts";
import { runFixes, type FixOptions } from "./fixes.ts";
import { nightPaths } from "./records.ts";

/** Returns the exit code: 0 when the leak is proven fixed. */
export async function fixOne(
  options: FixOptions,
  id: string,
  print: (line: string) => void,
): Promise<number> {
  const dir = join(options.runsDir, options.name);
  // Refuses to start beside a night that is still running.
  await stopLeftover(nightPaths(dir).app);
  const { leaks } = await runFixes(options, id);
  const leak = leaks.find((one) => one.id === id);
  print(`${id}: ${leak?.state ?? "unknown"}`);
  const why = leak?.reason ?? leak?.waiting;
  if (why) print(`Why: ${why}`);
  if (leak?.pr) print(`Pull request: ${leak.pr}`);
  const diff = join(nightPaths(dir).fix(id), "diff.patch");
  if (existsSync(diff)) print(`Diff: ${diff}`);
  return leak?.state === "proven" ? 0 : 1;
}
