/** Runs one case and prints its CaseResult: `npx tsx scripts/one-case.ts <caseId>`. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { plainName } from "../src/core/paths.ts";
import { runCase } from "../src/drive/case.ts";
import { ROOT, loadTarget, type TargetPack } from "../src/drive/target.ts";

export interface Output {
  result(line: string): void;
  note(line: string): void;
}

/** Returns the exit code: 0 when the case ran to the end, leaking or not. */
export async function main(
  args: string[],
  env: NodeJS.ProcessEnv,
  output: Output,
  load: (name: string) => Promise<TargetPack> = loadTarget,
  workDir = join(ROOT, "work", "cases"),
): Promise<number> {
  const [given] = args;
  if (!given) {
    output.note("Usage: npx tsx scripts/one-case.ts <caseId>");
    return 1;
  }
  // A case id becomes a folder name. A later pass ends in `~<number>`.
  const caseId = plainName(given, "case", /^\w[\w.-]*(~\d+)?$/);
  const pack = await load(caseId.split(".")[0] ?? "");
  const codeDir = env[pack.codeDirEnv];
  if (!codeDir) {
    output.note(`Set ${pack.codeDirEnv} in .env`);
    return 1;
  }
  const result = await runCase(pack, caseId, { codeDir, workDir });
  output.note(`Case folder: ${join(workDir, caseId)}`);
  output.result(JSON.stringify(result, null, 2));
  return result.status === "error" ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = join(ROOT, ".env");
  if (existsSync(file)) process.loadEnvFile(file);
  const output = { result: console.log, note: console.error };
  process.exitCode = await main(process.argv.slice(2), process.env, output);
}
