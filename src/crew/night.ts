/** A night: every job of the plan, pass after pass, safe to kill and start again. */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { logEvent } from "../core/log.ts";
import type { CaseResult } from "../core/types.ts";
import { runCase, type CaseOptions } from "../drive/case.ts";
import { stopLeftover } from "../drive/pids.ts";
import { loadTarget, type TargetPack } from "../drive/target.ts";
import { jobState, runJob } from "./job.ts";
import { buildPlan, loadOrMakePlan, passId, type Job, type Plan } from "./plan.ts";
import { keyOf, nightPaths, readResults } from "./records.ts";
import { writeReport } from "./report.ts";
import { anyWaiting, giveUp } from "./waiting.ts";

const ALIVE_MS = 60_000;
const HOUR_MS = 3_600_000;

export interface NightOptions {
  name: string;
  targets: string[];
  only?: string | undefined;
  /** The least time to run. */
  hours: number;
  runsDir: string;
  workDir: string;
  env: NodeJS.ProcessEnv;
  load?: (name: string) => Promise<TargetPack>;
  runCase?: (pack: TargetPack, caseId: string, options: CaseOptions) => Promise<CaseResult>;
  aliveMs?: number;
  /**
   * Fixes what pass 1 found, and is called again for leaks left waiting on a usage
   * limit. Returns, by target, the code with every proven fix in.
   */
  fix?: () => Promise<Record<string, string>>;
}

interface Night {
  dir: string;
  plan: Plan;
  restart: boolean;
  deadline: number;
  run: (job: Job, caseId: string) => Promise<CaseResult>;
  /** Makes fixes, and runs later cases on the fixed code. */
  fix: () => Promise<void>;
  /** Jobs still to run in this pass. */
  left: number;
  failed: number;
}

const done = (dir: string) => readResults(dir).length;
const log = (dir: string, message: string) => logEvent(nightPaths(dir).log, "night", message);
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Finds each target's code before anything runs, so a wrong path fails at once. */
async function caseRunner(options: NightOptions, plan: Plan, dir: string) {
  const load = options.load ?? loadTarget;
  const targets = new Map<string, { pack: TargetPack; codeDir: string; programDir?: string }>();
  for (const name of plan.targets) {
    const pack = await load(name);
    const codeDir = options.env[pack.codeDirEnv];
    if (!codeDir || !existsSync(codeDir)) {
      throw new Error(`Set ${pack.codeDirEnv} in .env to the folder with ${name}'s code`);
    }
    targets.set(name, { pack, codeDir });
  }
  const workDir = join(options.workDir, options.name);
  const pidFile = nightPaths(dir).app;
  const run: Night["run"] = (job, caseId) => {
    const target = targets.get(job.target);
    if (!target) throw new Error(`The plan has no target ${job.target}`);
    const { pack, ...code } = target;
    return (options.runCase ?? runCase)(pack, caseId, { ...code, workDir, pidFile });
  };
  // A fix that cannot be made leaves the code as it was. The night goes on.
  const fix = async () => {
    if (!options.fix) return;
    try {
      for (const [name, fixed] of Object.entries(await options.fix())) {
        const target = targets.get(name);
        // The programs stay in the target's own folder, however often the code changes.
        const programDir = target?.programDir ?? target?.codeDir;
        if (target && programDir) targets.set(name, { ...target, programDir, codeDir: fixed });
      }
    } catch (error) {
      log(dir, `fixes FAILED ${reason(error)}`);
    }
  };
  return { run, fix };
}

/** Stops what a killed run left, writes the start line and reads or makes the plan. */
async function openNight(options: NightOptions): Promise<Night> {
  const dir = join(options.runsDir, options.name);
  const paths = nightPaths(dir);
  const restart = existsSync(paths.log);
  const leftover = await stopLeftover(paths.app);
  const again = restart ? " (restart)" : "";
  log(dir, `start hours=${options.hours} cases already done=${done(dir)}${again}`);
  if (leftover !== undefined) log(dir, `stopped left-over app pid=${leftover}`);

  const load = options.load ?? loadTarget;
  const plan = await loadOrMakePlan(paths.plan, async () =>
    buildPlan(await Promise.all(options.targets.map((name) => load(name))), options.only),
  );
  const deadline = Date.now() + options.hours * HOUR_MS;
  const code = await caseRunner(options, plan, dir);
  return { dir, plan, restart, deadline, ...code, left: 0, failed: 0 };
}

function startedBefore(dir: string, keys: string[]): boolean {
  const saved = new Set(readResults(dir).map(keyOf));
  return keys.some((key) => saved.has(key) || existsSync(nightPaths(dir).checkpoint(key)));
}

/** A job that fails is logged and left for the next start. The night goes on. */
async function nightJob(night: Night, job: Job, pass: number): Promise<void> {
  const { dir } = night;
  const key = passId(job.id, pass);
  const { saved, next } = await jobState(dir, key);
  if (!next) return;
  const cases = readResults(dir).filter((result) => keyOf(result) === key).length;
  if (night.restart && (saved || cases > 0)) {
    log(dir, `RESUME job=${key} step=${next} cases already done=${cases}`);
  }
  try {
    await runJob({ job, pass, dir, runCase: (caseId) => night.run(job, caseId) });
  } catch (error) {
    night.failed += 1;
    log(dir, `job=${key} FAILED ${reason(error)}`);
  }
}

/**
 * Runs one pass. The first always runs whole. In a later one, once the time is up no
 * new job starts; a job already started is finished. Returns false if any was left.
 */
async function runPass(night: Night, pass: number): Promise<boolean> {
  const { dir, plan } = night;
  let skipped = 0;
  night.left = plan.jobs.length;
  for (const job of plan.jobs) {
    const late = pass > 1 && Date.now() >= night.deadline;
    if (late && !startedBefore(dir, [passId(job.id, pass)])) skipped += 1;
    else await nightJob(night, job, pass);
    night.left -= 1;
  }
  if (skipped > 0) log(dir, `time is up: pass=${pass} stops with jobs not run=${skipped}`);
  return skipped === 0;
}

/** Passes until the time is up. */
async function runPasses(night: Night): Promise<number> {
  const { dir, plan } = night;
  for (let pass = 1; ; pass++) {
    const keys = plan.jobs.map((job) => passId(job.id, pass));
    const over = Date.now() >= night.deadline;
    if (pass > 1 && over && !startedBefore(dir, keys)) return pass - 1;
    if (pass > 1) log(dir, `pass=${pass} with new dye`);
    const before = done(dir);
    const failedBefore = night.failed;
    if (!(await runPass(night, pass))) return pass;
    // Fixes come between the first pass and the next, however late it is.
    if (pass === 1) await night.fix();
    // A later pass that ran something is a while later, so a usage limit may be over.
    // One replayed after a restart ran nothing and is no reason to ask again.
    else if (done(dir) > before && Date.now() < night.deadline && (await anyWaiting(dir))) {
      await night.fix();
    }
    // Repeating a pass that could not run anything would only spin.
    if (night.failed > failedBefore && done(dir) === before) return pass;
  }
}

/** A report that cannot be written is logged. It never changes how the night ends. */
async function nightReport(dir: string): Promise<void> {
  try {
    await writeReport(dir);
  } catch (error) {
    log(dir, `report FAILED ${reason(error)}`);
  }
}

/** Returns how many jobs failed. */
export async function runNight(options: NightOptions): Promise<number> {
  const night = await openNight(options);
  const alive = setInterval(() => {
    log(night.dir, `alive cases done=${done(night.dir)} jobs left=${night.left}`);
  }, options.aliveMs ?? ALIVE_MS);
  try {
    const passes = await runPasses(night);
    await giveUp(night.dir);
    log(night.dir, `done cases=${done(night.dir)} passes=${passes} jobs failed=${night.failed}`);
    return night.failed;
  } finally {
    clearInterval(alive);
    await nightReport(night.dir);
  }
}
