/** One job as an Omega workflow: prepare, drive, detect, record. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  AgentWorkflowRunner,
  createOmega,
  defineTool,
  defineWorkflow,
  toolStep,
  type AgentWorkflowCheckpoint,
  type JsonObject,
} from "@future-agi/omega-core";
import { writeFileAtomic } from "../core/files.ts";
import { appendRecord } from "../core/ledger.ts";
import { logEvent } from "../core/log.ts";
import type { CaseResult } from "../core/types.ts";
import { passId, type Job } from "./plan.ts";
import { nightPaths, readCaseLines, readResults } from "./records.ts";

const STEPS = ["prepare", "drive", "detect", "record"] as const;
type Step = (typeof STEPS)[number];
type Work = Record<Step, () => Promise<JsonObject>>;

export interface JobRun {
  job: Job;
  pass: number;
  /** The night's folder. */
  dir: string;
  runCase: (caseId: string) => Promise<CaseResult>;
}

/** The job's finished cases, by case id. */
function finished(dir: string, ids: string[]): Map<string, CaseResult> {
  const wanted = new Set(ids);
  const results = readResults(dir).filter(({ caseId }) => wanted.has(caseId));
  return new Map(results.map((result) => [result.caseId, result]));
}

function seconds({ startedAt, endedAt }: CaseResult): string {
  return ((Date.parse(endedAt) - Date.parse(startedAt)) / 1000).toFixed(1);
}

/**
 * Drives and searches each case that is not saved yet, saving each as it ends. A case
 * saved just before a kill may have no log line, so that line is written now.
 */
async function driveCases({ dir, runCase }: JobRun, key: string, ids: string[]) {
  const paths = nightPaths(dir);
  const saved = finished(dir, ids);
  const logged = new Set(
    readCaseLines(dir)
      .filter((line) => line.key === key && line.event !== "start")
      .map((line) => line.number),
  );
  for (const [index, caseId] of ids.entries()) {
    const number = index + 1;
    const line = `job=${key} case=${number}/${ids.length}`;
    let result = saved.get(caseId);
    if (!result) {
      logEvent(paths.log, "driver", `${line} start`);
      result = await runCase(caseId);
      appendRecord(paths.cases, result);
    }
    if (!logged.has(number)) {
      logEvent(paths.log, "driver", `${line} ${result.status} ${seconds(result)}s`);
    }
  }
  return { cases: ids.length };
}

function stepsOf(run: JobRun): Work {
  const paths = nightPaths(run.dir);
  const key = passId(run.job.id, run.pass);
  const ids = run.job.cases.map((id) => passId(id, run.pass));
  const save = (name: string, data: object) =>
    writeFileAtomic(join(paths.job(key), name), JSON.stringify(data));
  return {
    async prepare() {
      await save("cases.json", ids);
      return { cases: ids.length };
    },
    drive: () => driveCases(run, key, ids),
    // Each case is searched as it is driven. This makes sure none was missed.
    detect() {
      const searched = finished(run.dir, ids).size;
      if (searched !== ids.length) {
        throw new Error(`${ids.length - searched} cases have no result`);
      }
      return Promise.resolve({ searched });
    },
    async record() {
      const counts = { clean: 0, leak: 0, error: 0 };
      for (const { status } of finished(run.dir, ids).values()) counts[status] += 1;
      await save("result.json", counts);
      const { clean, leak, error } = counts;
      logEvent(paths.log, "night", `job=${key} done clean=${clean} leak=${leak} error=${error}`);
      return counts;
    },
  };
}

async function readCheckpoint(path: string): Promise<AgentWorkflowCheckpoint | undefined> {
  if (!existsSync(path)) return undefined;
  return JSON.parse(await readFile(path, "utf8")) as AgentWorkflowCheckpoint;
}

/** Where a job is: finished, or the step it would continue from. */
export async function jobState(dir: string, key: string) {
  const saved = await readCheckpoint(nightPaths(dir).checkpoint(key));
  const next = STEPS.find((step) => !saved?.completedNodeIds.includes(step));
  return { saved, next };
}

/** Runs a job's workflow from its last checkpoint. A finished job is left alone. */
export async function runJob(run: JobRun): Promise<void> {
  const key = passId(run.job.id, run.pass);
  const { saved, next } = await jobState(run.dir, key);
  if (!next) return;

  const work = stepsOf(run);
  let failure: unknown;
  const tools = STEPS.map((name) =>
    defineTool({
      name,
      description: `${name} the job`,
      inputSchema: { type: "object" },
      execute: async () => {
        try {
          return await work[name]();
        } catch (error) {
          failure = error;
          throw error;
        }
      },
    }),
  );
  const app = createOmega({ providers: [], tools });
  const { workflow } = defineWorkflow({
    name: key,
    steps: STEPS.map((name) => toolStep(name, name)),
  });
  const runner = new AgentWorkflowRunner({
    runtime: app.runtime,
    agents: [],
    // With the journal on, a step that was interrupted refuses to run again.
    journal: false,
    onEvent: async (event) => {
      if (event.kind !== "workflow.checkpointed") return;
      const path = nightPaths(run.dir).checkpoint(key);
      await writeFileAtomic(path, JSON.stringify(event.checkpoint));
    },
  });
  const output = saved
    ? await runner.resume(workflow, { input: saved.state.input ?? null }, { checkpoint: saved })
    : await runner.run(workflow, { input: { jobId: key } });
  if (output.status !== "succeeded") {
    throw failure instanceof Error ? failure : new Error(`The workflow ${output.status}`);
  }
}
