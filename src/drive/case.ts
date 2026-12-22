import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { findLeaks, searchCase } from "../core/detect.ts";
import { makeDye } from "../core/dye.ts";
import type { CaseResult, Dye, Hit } from "../core/types.ts";
import { capture, startApp } from "./app.ts";
import { browsers, type Flow } from "./client.ts";
import { startStub, type Stub, type StubScript } from "./stub.ts";
import { ROOT, parseCaseId, type CaseParts, type TargetPack } from "./target.ts";

export interface CaseOptions {
  /** Where the target's code is. */
  codeDir: string;
  /** The case gets a fresh folder of its own in here. */
  workDir: string;
  /** Where the app's process id is saved while it runs. */
  pidFile?: string;
}

interface TargetCode {
  flows: Record<string, Flow>;
  stubScript(dye: Dye): StubScript;
}

async function targetCode(name: string): Promise<TargetCode> {
  const load = (file: string) => import(pathToFileURL(join(ROOT, "targets", name, file)).href);
  const { flows } = (await load("flows.ts")) as Pick<TargetCode, "flows">;
  const { stubScript } = (await load("stub.ts")) as Pick<TargetCode, "stubScript">;
  return { flows, stubScript };
}

interface Run {
  pack: TargetPack;
  parts: CaseParts;
  dye: Dye;
  dir: string;
  codeDir: string;
  flow: Flow;
  stub: Stub;
  statuses: number[];
  saved: () => void;
  pidFile: string | undefined;
}

/** Starts a fresh app, runs the flow and always stops the app again. */
async function drive(run: Run) {
  const { pack, parts, dye, dir, codeDir, flow, stub, statuses, saved, pidFile } = run;
  const app = await startApp(pack, { codeDir, caseDir: dir, stubUrl: stub.url, pidFile });
  try {
    const failing = parts.failure !== "none";
    await flow({
      dye,
      language: parts.language,
      visitor: browsers(app.url, join(dir, "response"), statuses),
      arm: () => stub.setMode(parts.failure),
      failing,
      saved,
    });
    // A case that never reached its failure proves nothing about it.
    if (failing && !stub.failed()) throw new Error(`${parts.failure} never happened`);
  } finally {
    await app.stop();
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Runs one case from nothing and searches what it left behind. A case that could not
 * finish is an `error`, and still carries whatever leaks were found.
 */
export async function runCase(
  pack: TargetPack,
  caseId: string,
  { codeDir, workDir, pidFile }: CaseOptions,
): Promise<CaseResult> {
  const parts = parseCaseId(pack, caseId);
  const code = await targetCode(pack.name);
  const flow = code.flows[parts.flow];
  if (!flow) throw new Error(`${pack.name} has no flow ${parts.flow}`);
  const dye = makeDye(caseId);
  // Absolute: the app runs in the target's folder, and must never write in it.
  const dir = resolve(workDir, caseId);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });

  const startedAt = new Date().toISOString();
  const statuses: number[] = [];
  let hits: Hit[] = [];
  let error: string | undefined;
  let draftSaved = false;
  const saved = () => {
    draftSaved = true;
  };
  const stub = await startStub(code.stubScript(dye), join(dir, "outgoing"));
  try {
    await drive({ pack, parts, dye, dir, codeDir, flow, stub, statuses, saved, pidFile });
  } catch (failed) {
    error = message(failed);
  } finally {
    await stub.close();
  }
  try {
    const found = await searchCase(dye, dir, await capture(pack, dir));
    const { flow: name, failure } = parts;
    hits = findLeaks(found, pack.policy, { flow: name, failure, saved: draftSaved });
  } catch (failed) {
    error ??= message(failed);
  }

  const found = hits.length > 0 ? "leak" : "clean";
  return {
    caseId,
    jobId: parts.jobId,
    startedAt,
    endedAt: new Date().toISOString(),
    status: error === undefined ? found : "error",
    hits,
    httpStatus: statuses,
    ...(error === undefined ? {} : { error }),
  };
}
