/** What the report says about each leak, and what it leaves for a person. */
import { makeDye } from "../core/dye.ts";
import type { CaseResult, Leak } from "../core/types.ts";
import { matches, type Attempt, type Saved } from "./report-data.ts";

const REASON_CHARS = 300;

export type Tone = "good" | "bad" | "wait";

export interface LeakView {
  title: string;
  state: string;
  tone: Tone;
  /** The made-up person of the case shown. */
  person: string;
  where: string;
  before: string;
  /** Missing for the voice recording, whose bytes cannot be read. */
  excerpt?: string;
  after: string[];
  pr?: string;
  refused: { attempt: number; reasons: string[] }[];
}

export interface Turn {
  text: string;
  pr?: string;
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const short = (text: string) =>
  text.length > REASON_CHARS ? `${text.slice(0, REASON_CHARS)}…` : text;

const STATES: Record<Leak["state"], [string, Tone]> = {
  proven: ["Fixed and proven", "good"],
  "needs-human": ["Needs you", "bad"],
  found: ["Not fixed yet", "wait"],
  fixing: ["Fix not finished", "wait"],
};

function exampleCase(leak: Leak, results: CaseResult[]): string {
  const { where, excerpt } = leak.example;
  const shown = results.find(
    ({ caseId, hits }) =>
      leak.caseIds.includes(caseId) &&
      hits.some((hit) => hit.where === where && hit.excerpt === excerpt),
  );
  return shown?.caseId ?? leak.caseIds[0] ?? "";
}

/** Later passes plant new dye in the same cases, on the code with the proven fixes. */
function laterPasses(leak: Leak, results: CaseResult[]): string[] {
  const later = results.filter(({ caseId }) => {
    const [first = "", pass] = caseId.split("~");
    return pass !== undefined && leak.caseIds.some((id) => id.split("~")[0] === first);
  });
  if (later.length === 0) return [];
  const again = later.filter((result) =>
    result.hits.some((hit) => matches(leak.signs, leak.target, result, hit)),
  );
  const ran = count(later.length, "case");
  return [`Later passes ran ${ran} of these again with new dye: ${again.length} showed it.`];
}

function afterFix(leak: Leak, attempts: Attempt[]): string {
  if (leak.waiting !== undefined) return "It is waiting for a usage limit to pass.";
  if (leak.state === "found") return "No fix has been tried.";
  if (leak.state === "fixing") return "A fix was being made when the log ends.";
  if (leak.state === "needs-human") return "There is no proven fix, so there is no after.";
  const passed = attempts.findLast(({ verdict }) => verdict?.pass)?.verdict;
  const total = passed ? ` ${count(passed.casesRun, "case")} ran in all,` : "";
  return (
    `The ${count(leak.caseIds.length, "leaking case")} ran again on the fixed code and ` +
    `did not show it.${total} and the app's own tests passed.`
  );
}

export function leakView(leak: Leak, saved: Saved): LeakView {
  const attempts = saved.attempts.get(leak.id) ?? [];
  const [state, tone] = STATES[leak.state];
  const caseId = exampleCase(leak, saved.results);
  const { child, mother, phone } = makeDye(caseId);
  const { field, place, where, form, excerpt } = leak.example;
  const refused = attempts.flatMap(({ number, verdict }) =>
    verdict && !verdict.pass ? [{ attempt: number, reasons: verdict.reasons.map(short) }] : [],
  );
  const clip = field === "clip";
  return {
    title: leak.title,
    state,
    tone,
    person: `${child}, child of ${mother}, phone ${phone}`,
    where: `${field} in ${place}: ${where}`,
    before:
      `Found in ${count(leak.caseIds.length, "case")}, such as ${caseId}. ` +
      (clip ? "The voice recording itself was there, byte for byte." : `Written as ${form} text:`),
    ...(clip ? {} : { excerpt }),
    after: [afterFix(leak, attempts), ...laterPasses(leak, saved.results)],
    ...(leak.pr === undefined ? {} : { pr: leak.pr }),
    refused,
  };
}

/** A recording an unconfirmed draft keeps is allowed. How long is a person's decision. */
function draftDecision(results: CaseResult[]): Turn[] {
  const kept = results.filter(({ draftClip }) => draftClip !== undefined);
  if (kept.length === 0) return [];
  const part = (index: number) =>
    [...new Set(kept.map(({ jobId }) => jobId.split(".")[index]))].join(", ");
  return [
    {
      text:
        `Decide how long to keep the voice recording of a draft nobody confirmed. ` +
        `${count(kept.length, "case")} left one on the server (flows: ${part(1)}; ` +
        `failures: ${part(2)}). This is not counted as a leak.`,
    },
  ];
}

/** Decisions only a person can make first, then pull requests waiting for a review. */
export function turns({ leaks, results }: Saved): Turn[] {
  const stuck = leaks
    .filter(({ state }) => state === "needs-human")
    .map(({ title, reason, pr }) => ({
      text: `${title}: ${short(reason ?? "no reason was saved")}`,
      ...(pr === undefined ? {} : { pr }),
    }));
  const review = leaks.flatMap(({ state, title, pr }) =>
    state === "proven" && pr !== undefined ? [{ text: `Review the fix for ${title}`, pr }] : [],
  );
  return [...stuck, ...draftDecision(results), ...review];
}
