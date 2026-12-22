import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runNight, type NightOptions } from "./crew/night.ts";
import { verifyLog } from "./crew/verify.ts";
import { ROOT } from "./drive/target.ts";

/** The hours a night must have run for verify-log, as SPEC.md asks. */
const VERIFY_HOURS = 6;

const OPTIONS = {
  name: { type: "string" },
  targets: { type: "string", default: "boldidi" },
  only: { type: "string" },
  hours: { type: "string" },
  "runs-dir": { type: "string" },
  "work-dir": { type: "string" },
} as const;

type Print = (line: string) => void;

function read(args: string[]) {
  const { values } = parseArgs({ args, options: OPTIONS });
  const { name } = values;
  if (!name) throw new Error("Say which night with --name");
  const hours = values.hours === undefined ? undefined : Number(values.hours);
  if (hours !== undefined && !(hours >= 0)) throw new Error("--hours must be a number");
  const runsDir = values["runs-dir"] ?? join(ROOT, "runs");
  const workDir = values["work-dir"] ?? join(ROOT, "work", "nights");
  return { ...values, name, hours, runsDir, workDir };
}

async function night(args: string[], print: Print): Promise<number> {
  const { name, targets, only, hours = 0, runsDir, workDir } = read(args);
  const options: NightOptions = {
    name,
    targets: targets.split(","),
    only,
    hours,
    runsDir,
    workDir,
    env: process.env,
  };
  const failed = await runNight(options);
  print(`Night ${name}: ${failed} jobs failed. Log: ${join(runsDir, name, "night-shift.log")}`);
  return failed === 0 ? 0 : 1;
}

function verify(args: string[], print: Print): number {
  const { name, hours = VERIFY_HOURS, runsDir } = read(args);
  const problems = verifyLog(join(runsDir, name), hours);
  for (const problem of problems) print(problem);
  print(problems.length === 0 ? `${name}: the log passed` : `${name}: the log FAILED`);
  return problems.length === 0 ? 0 : 1;
}

const COMMANDS: Record<string, (args: string[], print: Print) => number | Promise<number>> = {
  night,
  "verify-log": verify,
};

/** Returns the exit code. */
export async function run(args: string[], print: Print): Promise<number> {
  const [name = "(no command)", ...rest] = args;
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command) {
    print(`${name}: not built yet`);
    return 1;
  }
  try {
    return await command(rest, print);
  } catch (error) {
    print(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = join(ROOT, ".env");
  if (existsSync(file)) process.loadEnvFile(file);
  process.exitCode = await run(process.argv.slice(2), console.error);
}
