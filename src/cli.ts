import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { folderInside, plainName } from "./core/paths.ts";
import { fixOne } from "./crew/fix-one.ts";
import { runFixes } from "./crew/fixes.ts";
import { runNight, type NightOptions } from "./crew/night.ts";
import { plugTest } from "./crew/plug.ts";
import { readResults } from "./crew/records.ts";
import { writeReport } from "./crew/report.ts";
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
  leak: { type: "string" },
  "no-fix": { type: "boolean" },
} as const;

type Print = (line: string) => void;

/** The plug test's night: one job of quick cases, a few of which are saved before the kill. */
const PLUG_JOB = "boldidi.visit_confirm.llm_down";
const PLUG_KILL_AT = 5;

/** A night's folders are in DyeTest, or in the temporary folder for a throwaway run. */
const folder = (path: string) => folderInside(path, [ROOT, tmpdir()]);

/** Reads the arguments. Every name and folder in them is checked here and nowhere else. */
function read(args: string[], defaultName?: string) {
  const { values } = parseArgs({ args, options: OPTIONS });
  const given = values.name ?? defaultName;
  if (given === undefined) throw new Error("Say which night with --name");
  const name = plainName(given, "night");
  const targets = values.targets.split(",").map((target) => plainName(target, "target"));
  const leak = values.leak === undefined ? undefined : plainName(values.leak, "leak");
  const hours = values.hours === undefined ? undefined : Number(values.hours);
  if (hours !== undefined && !(hours >= 0)) throw new Error("--hours must be a number");
  const runsDir = folder(values["runs-dir"] ?? join(ROOT, "runs"));
  const workDir = folder(values["work-dir"] ?? join(ROOT, "work", "nights"));
  return { ...values, name, targets, leak, hours, runsDir, workDir };
}

async function night(args: string[], print: Print): Promise<number> {
  const given = read(args);
  const { name, targets, only, hours = 0, runsDir, workDir } = given;
  const fixing = { name, runsDir, workDir, env: process.env };
  const fix = async () => (await runFixes(fixing)).codeDirs;
  const options: NightOptions = {
    ...(given["no-fix"] ? {} : { fix }),
    name,
    targets,
    only,
    hours,
    runsDir,
    workDir,
    env: process.env,
  };
  const failed = await runNight(options);
  const dir = join(runsDir, name);
  const errors = readResults(dir).filter(({ status }) => status === "error").length;
  const log = join(dir, "night-shift.log");
  print(`Night ${name}: ${failed} jobs failed, ${errors} cases ended in an error. Log: ${log}`);
  return failed === 0 ? 0 : 1;
}

function verify(args: string[], print: Print): number {
  const { name, hours = VERIFY_HOURS, runsDir } = read(args);
  const problems = verifyLog(join(runsDir, name), hours);
  for (const problem of problems) print(problem);
  print(problems.length === 0 ? `${name}: the log passed` : `${name}: the log FAILED`);
  return problems.length === 0 ? 0 : 1;
}

async function one(args: string[], print: Print): Promise<number> {
  const { name, leak, runsDir, workDir } = read(args);
  if (!leak) throw new Error("Say which leak with --leak");
  return fixOne({ name, runsDir, workDir, env: process.env }, leak, print);
}

async function report(args: string[], print: Print): Promise<number> {
  const { name, runsDir } = read(args);
  const { html, markdown } = await writeReport(join(runsDir, name));
  print(`Report: ${html}`);
  print(`Markdown: ${markdown}`);
  return 0;
}

/** One process, so kill -9 stops the night itself and not a wrapper around it. */
function startNight(args: string[]) {
  const cli = fileURLToPath(import.meta.url);
  const node = ["--import", "tsx", cli, "night", ...args];
  return spawn(process.execPath, node, { cwd: ROOT, stdio: "inherit" });
}

async function plug(args: string[], print: Print): Promise<number> {
  const given = read(args, `plug-${Date.now()}`);
  const { name, targets, only = PLUG_JOB } = given;
  // Its own folder under work/: a test is not one of the nights in runs/.
  const runsDir = given["runs-dir"] === undefined ? join(ROOT, "work", "plug") : given.runsDir;
  const workDir = given["work-dir"] === undefined ? join(runsDir, "cases") : given.workDir;
  const dir = join(runsDir, name);
  if (existsSync(dir)) throw new Error(`${dir} already exists. The plug test needs a new night.`);
  const night = ["--name", name, "--targets", targets.join(","), "--only", only, "--no-fix"];
  const start = () => startNight([...night, "--runs-dir", runsDir, "--work-dir", workDir]);

  const { rows, problems } = await plugTest({ dir, start, killAt: PLUG_KILL_AT });
  print(`Night: ${dir}`);
  for (const [label, count] of rows) print(`${label.padEnd(36)}${String(count).padStart(5)}`);
  for (const problem of problems) print(problem);
  print(problems.length === 0 ? "plug-test passed" : "plug-test FAILED");
  return problems.length === 0 ? 0 : 1;
}

const COMMANDS: Record<string, (args: string[], print: Print) => number | Promise<number>> = {
  night,
  "plug-test": plug,
  "verify-log": verify,
  "fix-one": one,
  report,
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
