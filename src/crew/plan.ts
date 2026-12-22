import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { writeFileAtomic } from "../core/files.ts";
import type { TargetPack } from "../drive/target.ts";

/** All cases sharing one target, flow and failure. */
export interface Job {
  id: string;
  target: string;
  /** Time-out jobs take over a minute a case. */
  slow: boolean;
  /** Case ids of the first pass. */
  cases: string[];
}

export interface Plan {
  targets: string[];
  only?: string;
  jobs: Job[];
}

/** The only shape of a time-out case: a name cannot change how a time-out behaves. */
const PLAIN_SHAPE = "english";

function job(pack: TargetPack, flow: string, failure: string): Job {
  const id = `${pack.name}.${flow}.${failure}`;
  const slow = failure.endsWith("_timeout");
  const shapes = slow ? [PLAIN_SHAPE] : pack.shapes;
  const cases = shapes.flatMap((shape) =>
    pack.languages.map((language) => `${id}.${shape}.${language}`),
  );
  return { id, target: pack.name, slow, cases };
}

function jobsOf(pack: TargetPack): Job[] {
  return pack.flows.flatMap((flow) =>
    pack.failures
      .filter((failure) => failure === "none" || pack.failureFlows.includes(flow))
      .map((failure) => job(pack, flow, failure)),
  );
}

/** Every job of the targets, quick ones first and time-out ones last. */
export function buildPlan(packs: TargetPack[], only?: string): Plan {
  const all = packs.flatMap(jobsOf).filter(({ id }) => only === undefined || id === only);
  if (all.length === 0) throw new Error(only ? `No job called ${only}` : "No jobs to run");
  const jobs = [...all.filter(({ slow }) => !slow), ...all.filter(({ slow }) => slow)];
  return { targets: packs.map(({ name }) => name), ...(only ? { only } : {}), jobs };
}

/** A later pass has the same cases with different dye. */
export function passId(id: string, pass: number): string {
  return pass === 1 ? id : `${id}~${pass}`;
}

/** The night's saved plan. It is made once, so a restart runs the same jobs. */
export async function loadOrMakePlan(path: string, make: () => Promise<Plan>): Promise<Plan> {
  if (existsSync(path)) return JSON.parse(await readFile(path, "utf8")) as Plan;
  const plan = await make();
  await writeFileAtomic(path, JSON.stringify(plan, null, 2));
  return plan;
}
