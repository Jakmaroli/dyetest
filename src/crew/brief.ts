/** The brief Tirion is given: what was found and what must stay true. Never how to change it. */
import type { CaseResult, Hit, Leak } from "../core/types.ts";
import type { TargetPack } from "../drive/target.ts";

const FAILURES: Record<string, string> = {
  none: "nothing fails",
  stt_down: "the speech-to-text service answers 503",
  stt_timeout: "the speech-to-text service never answers",
  llm_down: "the language model service answers 503",
  llm_timeout: "the language model service never answers",
  llm_echo: "the language model service answers 422 and repeats its input in the reply",
  llm_bad_json: "the language model service answers with cut-off JSON",
  tts_timeout: "the text-to-speech service never answers",
};

const MAX_EXAMPLES = 5;

const list = (lines: string[]) => lines.map((line) => `- ${line}`).join("\n");

const shownHit = ({ field, place, where, form, excerpt }: Hit) =>
  `${field} (as ${form}) in ${place}, file \`${where}\`: \`${excerpt.replace(/[`\r\n]+/g, " ")}\``;

/** The hits this leak is about, one for each field and file. */
export function hitsOf(leak: Leak, results: CaseResult[]): Hit[] {
  const cases = new Set(leak.caseIds);
  const found = new Map<string, Hit>();
  for (const result of results.filter(({ caseId }) => cases.has(caseId))) {
    for (const hit of result.hits) {
      const ours = leak.signs.some((s) => s.place === hit.place && s.where === hit.where);
      if (ours) found.set(JSON.stringify([hit.field, hit.place, hit.where]), hit);
    }
  }
  return [...found.values()];
}

function repeat(pack: TargetPack, leak: Leak): string {
  const failures = [...new Set(leak.signs.map(({ failure }) => failure))];
  return list([
    ...leak.flows.map((flow) => `Flow \`${flow}\`: ${pack.about?.[flow] ?? "see its name"}`),
    ...failures.map((name) => `Failure \`${name}\`: ${FAILURES[name] ?? name}`),
    `${leak.caseIds.length} cases showed it, such as \`${leak.caseIds[0] ?? ""}\` ` +
      "(target.flow.failure.name shape.language).",
  ]);
}

function mustStayTrue(pack: TargetPack, leak: Leak, hits: Hit[]): string {
  const fields = new Set(hits.map(({ field }) => field));
  const allowed = pack.policy.allowed
    .filter(({ field }) => fields.has(field))
    .map((r) => `${r.field} may be in ${r.place}${r.where ? ` under \`${r.where}\`` : ""}`);
  const gone = pack.policy.gone
    .filter(({ field, flows }) => fields.has(field) && flows.some((f) => leak.flows.includes(f)))
    .map((r) => `${r.field} must be gone from ${r.place} once the flow has ended`);
  return list([
    ...allowed,
    ...gone,
    "These values must not be found anywhere else, in any encoding.",
    "The app keeps working: its existing tests pass and other requests behave as before.",
  ]);
}

function refusal(reasons: string[]): string {
  if (reasons.length === 0) return "";
  return `
## Why the last attempt was refused

Any commits it made are already on this branch. Build on them.

${list(reasons.map((reason) => reason.replace(/\n/g, "\n  ")))}
`;
}

/** `test` is the command that runs the target's tests from the worktree. */
export function writeBrief(
  pack: TargetPack,
  leak: Leak,
  results: CaseResult[],
  test: string,
  refused: string[] = [],
): string {
  const hits = hitsOf(leak, results);
  return `# Data leak: ${leak.title}

Fake customer data was sent through this app and then found by a byte search where it
must not be. Every value is made up. Find the cause in this repository and fix it.

## What was found

${list(hits.slice(0, MAX_EXAMPLES).map(shownHit))}

File paths are relative to one test run's folder: \`data/\` is the app's DATA_DIR,
\`log/\` is what it printed, \`response/\` what it answered and \`outgoing/\` what it
sent to other services.

## How to repeat it

${repeat(pack, leak)}

## What must stay true

${mustStayTrue(pack, leak, hits)}

## Rules

${list([
  "Add a test that fails without your fix.",
  "Change at most 6 files.",
  "Do not remove or skip any test.",
  "Do not edit CI or SonarQube settings, and do not add NOSONAR.",
  `Run the tests with: \`${test}\``,
])}
${refusal(refused)}`;
}
