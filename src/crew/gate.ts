/** The Gatekeeper. Code only: the diff, the byte search again, and the target's tests. */
import { execFile } from "node:child_process";
import { isAbsolute, join } from "node:path";
import type { CaseResult, Hit, Leak } from "../core/types.ts";
import type { TargetPack } from "../drive/target.ts";
import { diffRefusals } from "./diff-rules.ts";
import { buildPlan, type Job } from "./plan.ts";
import { changes, patch } from "./worktree.ts";

const TEST_MS = 600_000;
const MAX_REASONS = 5;
const TAIL = 1500;

export type RunCase = (caseId: string) => Promise<CaseResult>;

export interface GateInput {
  leak: Leak;
  pack: TargetPack;
  /** The worktree with the fix committed. */
  tree: string;
  base: string;
  /** The first pass, from before the fix. */
  results: CaseResult[];
  /** Runs a case on the fixed code. */
  runFixed: RunCase;
  /** Runs a case on the code from before the fix. */
  runOriginal: RunCase;
  /** Where the target's own programs are, such as its Python. */
  programDir: string;
}

export interface Verdict {
  pass: boolean;
  reasons: string[];
  casesRun: number;
}

const hitKey = ({ field, place, where, form }: Hit) => JSON.stringify([field, place, where, form]);
const shown = ({ field, place, where }: Hit) => `${field} in ${place} (${where})`;

/** Hits the case did not have before. Another leak's old hits are not this fix's doing. */
async function newHits(input: GateInput, after: CaseResult): Promise<Hit[]> {
  if (after.hits.length === 0) return [];
  const saved = input.results.find(({ caseId }) => caseId === after.caseId);
  const before = saved ?? (await input.runOriginal(after.caseId));
  const known = new Set(before.hits.map(hitKey));
  return after.hits.filter((hit) => !known.has(hitKey(hit)));
}

/** What is wrong with one case after the fix. `ours` says it is one that leaked. */
async function caseProblem(input: GateInput, after: CaseResult, ours: boolean) {
  const { caseId, error } = after;
  if (after.status === "error") return `${caseId} could not run: ${error ?? "unknown"}`;
  const still = ours
    ? after.hits.find((hit) =>
        input.leak.signs.some((s) => s.place === hit.place && s.where === hit.where),
      )
    : undefined;
  if (still) return `${caseId} still leaks: ${shown(still)}`;
  const [added] = await newHits(input, after);
  return added ? `${caseId} has a new leak: ${shown(added)}` : undefined;
}

async function checkCases(input: GateInput, ids: string[], ours: boolean, verdict: Verdict) {
  for (const caseId of ids) {
    if (verdict.reasons.length >= MAX_REASONS) return;
    const problem = await caseProblem(input, await input.runFixed(caseId), ours);
    verdict.casesRun += 1;
    if (problem) verdict.reasons.push(problem);
  }
}

/** Every other quick case of the leak's flows. */
export function otherCases(pack: TargetPack, leak: Leak): string[] {
  const inFlow = ({ id, slow }: Job) => !slow && leak.flows.includes(id.split(".")[1] ?? "");
  const leaked = new Set(leak.caseIds);
  return buildPlan([pack])
    .jobs.filter(inFlow)
    .flatMap(({ cases }) => cases)
    .filter((id) => !leaked.has(id));
}

/** The target's test command, with a program inside the target found there. */
export function testCommand(pack: TargetPack, programDir: string): string[] {
  const [program = "", ...args] = pack.test ?? [];
  const inside = program.includes("/") && !isAbsolute(program);
  return program ? [inside ? join(programDir, program) : program, ...args] : [];
}

function testProblem({ pack, tree, programDir }: GateInput): Promise<string | undefined> {
  const [program, ...args] = testCommand(pack, programDir);
  if (!program) return Promise.resolve("target.yaml names no test command");
  const env: NodeJS.ProcessEnv = { LANG: "C.UTF-8", PYTHONDONTWRITEBYTECODE: "1" };
  for (const name of ["PATH", "HOME"]) env[name] = process.env[name];
  const options = { cwd: tree, env, timeout: TEST_MS, maxBuffer: 32 * 1024 * 1024 };
  return new Promise((done) => {
    execFile(program, args, options, (error, stdout, stderr) => {
      const said = `${stdout}${stderr}`.trim().slice(-TAIL);
      done(error ? `The target's tests failed: ${said || error.message}` : undefined);
    });
  });
}

/** Step 4 of the fix loop, in its order. The first stage that fails ends it. */
export async function gate(input: GateInput): Promise<Verdict> {
  const { tree, base, leak, pack } = input;
  const reasons = diffRefusals(changes(tree, base), patch(tree, base));
  const verdict: Verdict = { pass: false, reasons, casesRun: 0 };
  if (reasons.length > 0) return verdict;
  await checkCases(input, leak.caseIds, true, verdict);
  if (verdict.reasons.length > 0) return verdict;
  const failed = await testProblem(input);
  if (failed) return { ...verdict, reasons: [failed] };
  await checkCases(input, otherCases(pack, leak), false, verdict);
  return { ...verdict, pass: verdict.reasons.length === 0 };
}
