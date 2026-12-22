/** The whole report as plain text, before it is made into HTML or Markdown. */
import type { LogEntry } from "../core/log.ts";
import type { CaseResult } from "../core/types.ts";
import type { Saved } from "./report-data.ts";
import { count, leakView, short, turns, type LeakView, type Turn } from "./report-leaks.ts";
import type { Job } from "./plan.ts";

export interface Cell {
  tone: "leak" | "clean" | "unknown";
  text: string;
}

export interface Grid {
  target: string;
  failures: string[];
  rows: { flow: string; cells: Cell[] }[];
}

export interface Report {
  name: string;
  headline: string;
  turn: Turn[];
  leaks: LeakView[];
  grids: Grid[];
  unchecked: string[];
  facts: [label: string, value: string][];
}

const starts = (log: LogEntry[]) =>
  log.filter(({ role, message }) => role === "night" && message.startsWith("start "));

/** The closing line of the night, unless it was started again after that. */
function closing(log: LogEntry[]): LogEntry | undefined {
  const last = log.findLast(({ role, message }) => role === "night" && /^(start|done) /.test(message));
  return last?.message.startsWith("done ") ? last : undefined;
}

const shownTime = (time: string) => `${time.slice(0, 10)} ${time.slice(11, 16)} UTC`;

/** Planned cases of the first pass that have no result. */
function notRun({ plan, results }: Saved): string[] {
  const ran = new Set(results.map(({ caseId }) => caseId));
  return (plan?.jobs ?? []).flatMap(({ cases }) => cases).filter((id) => !ran.has(id));
}

function headline(saved: Saved, missing: number): string {
  const { results, leaks, log } = saved;
  const unfinished = closing(log) ? "" : "This night has not finished. ";
  const errors = results.filter(({ status }) => status === "error").length;
  if (leaks.length === 0) {
    if (results.length === 0) return `${unfinished}No case has run, so nothing is known yet.`;
    const ran = count(results.length - errors, "case");
    if (errors + missing === 0) {
      return `${unfinished}Nothing found: ${ran} ran and no fake data was where it should not be.`;
    }
    return `${unfinished}Nothing found in ${ran}, but ${errors + missing} could not be checked.`;
  }
  const having = (state: string) => leaks.filter((leak) => leak.state === state).length;
  const human = having("needs-human");
  const open = having("found") + having("fixing");
  const rest = open > 0 ? `, ${open} not fixed yet` : "";
  return (
    `${unfinished}Data leaked in ${count(leaks.length, "place")}: ` +
    `${having("proven")} fixed and proven, ${human} ${human === 1 ? "needs" : "need"} you${rest}.`
  );
}

function cell(job: Job | undefined, results: CaseResult[]): Cell {
  if (!job) return { tone: "unknown", text: "–" };
  const mine = results.filter(({ jobId }) => jobId === job.id);
  const leaked = mine.filter(({ hits }) => hits.length > 0).length;
  if (leaked > 0) return { tone: "leak", text: `${leaked} leaked` };
  const ran = new Set(mine.map(({ caseId }) => caseId));
  if (!job.cases.every((id) => ran.has(id))) return { tone: "unknown", text: "not run" };
  if (mine.some(({ status }) => status === "error")) return { tone: "unknown", text: "error" };
  return { tone: "clean", text: "clean" };
}

function grid(target: string, jobs: Job[], results: CaseResult[]): Grid {
  const mine = jobs.filter((job) => job.target === target);
  const part = (index: number) => [...new Set(mine.map(({ id }) => id.split(".")[index] ?? ""))];
  const failures = part(2);
  const rows = part(1).map((flow) => ({
    flow,
    cells: failures.map((failure) =>
      cell(
        mine.find(({ id }) => id === `${target}.${flow}.${failure}`),
        results,
      ),
    ),
  }));
  return { target, failures, rows };
}

const NOTES: [role: string, pattern: RegExp, says: (message: string) => string][] = [
  ["night", /^job=\S+ FAILED /, (m) => `A job stopped with an error: ${m}`],
  ["night", /^fixes FAILED /, (m) => `The fixes stopped with an error: ${m}`],
  ["night", /^time is up: /, (m) => `A later pass was cut short, ${m}`],
  ["triage", /^model unavailable/, () => "The grouping model did not work, so leaks were grouped by code."],
  ["fix", /clashes with another fix/, (m) => m],
  ["fix", /not published: /, (m) => m],
];

function logNotes(log: LogEntry[]): string[] {
  const notes = log.flatMap(({ role, message }) => {
    const note = NOTES.find(([from, pattern]) => from === role && pattern.test(message));
    return note ? [short(note[2](message))] : [];
  });
  return [...new Set(notes)];
}

const ALWAYS = [
  "Outside services (speech, language model, voice) were fake stand-ins, not the real ones.",
  "The search knows plain, URL, JSON, Base64, HTML and lower-case forms. A value that was " +
    "translated, split or encrypted would not be seen.",
  "PINs were searched for only in logs and responses.",
];

function unchecked(saved: Saved, missing: number): string[] {
  const errors = saved.results.filter(({ status }) => status === "error");
  const why = [...new Set(errors.map(({ error }) => short(error ?? "no reason saved")))];
  return [
    ...(missing > 0 ? [`${count(missing, "planned case")} did not run.`] : []),
    ...(errors.length > 0 ? [`${count(errors.length, "case")} ended in an error.`] : []),
    ...why.map((reason) => `Error: ${reason}`),
    ...logNotes(saved.log),
    ...ALWAYS,
  ];
}

function cost({ attempts }: Saved): string {
  const all = [...attempts.values()].flat();
  const costs = all.flatMap(({ costMicros }) => (costMicros === undefined ? [] : [costMicros]));
  if (costs.length === 0) return "Tirion reported none";
  const dollars = costs.reduce((sum, micros) => sum + micros, 0) / 1_000_000;
  return (
    `About $${dollars.toFixed(2)}, Tirion's own estimate, ` +
    `from ${costs.length} of ${count(all.length, "attempt")}`
  );
}

function facts(saved: Saved): Report["facts"] {
  const { log, results } = saved;
  const started = starts(log);
  const end = closing(log);
  const last = log.at(-1);
  const restarts = started.slice(1).map(({ time }) => shownTime(time));
  const of = (status: CaseResult["status"]) => results.filter((r) => r.status === status).length;
  return [
    ["Started", started[0] ? shownTime(started[0].time) : "not logged"],
    end
      ? ["Ended", shownTime(end.time)]
      : ["Last log line", last ? shownTime(last.time) : "none"],
    ["Cases", `${results.length}: ${of("clean")} clean, ${of("leak")} leaked, ${of("error")} error`],
    ["Restarts", restarts.length ? `${restarts.length}, at ${restarts.join(", ")}` : "none"],
    ["Model cost", cost(saved)],
  ];
}

export function buildReport(saved: Saved): Report {
  const missing = notRun(saved).length;
  const jobs = saved.plan?.jobs ?? [];
  const targets = [...new Set(jobs.map(({ target }) => target))];
  return {
    name: saved.name,
    headline: headline(saved, missing),
    turn: turns(saved),
    leaks: saved.leaks.map((leak) => leakView(leak, saved)),
    grids: targets.map((target) => grid(target, jobs, saved.results)),
    unchecked: unchecked(saved, missing),
    facts: facts(saved),
  };
}
