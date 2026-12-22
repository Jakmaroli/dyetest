/** The report as Markdown. All text is escaped, so none of it turns into markup. */
import { clean } from "./report-html.ts";
import type { LeakView, Turn } from "./report-leaks.ts";
import type { Grid, Report } from "./report-model.ts";

export const escapeMd = (text: string) =>
  clean(text)
    .replaceAll("\\", "\\\\")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll(/[`*_[\]()#|!~]/g, "\\$&")
    // Stops a bare address from the app becoming a link.
    .replaceAll("://", "\\://");

const m = escapeMd;

const link = (url: string | undefined) => {
  if (url === undefined) return "";
  return /^https:\/\/[^\s()<>]+$/.test(url) ? ` [pull request](${url})` : ` ${m(url)}`;
};

const list = (lines: string[]) => lines.map((line) => `- ${line}`).join("\n");

const turnList = (turn: Turn[]) =>
  turn.length === 0
    ? "Nothing for you to decide."
    : list(turn.map(({ text, pr }) => `${m(text)}${link(pr)}`));

function section(leak: LeakView): string {
  const refused = leak.refused.map(
    ({ attempt, reasons }) => `Attempt ${attempt} was refused:\n\n${list(reasons.map(m))}`,
  );
  return [
    `### ${m(leak.title)}`,
    `**${m(leak.state)}**${link(leak.pr)}`,
    `${m(leak.person)} (made up)`,
    m(leak.where),
    `Before: ${m(leak.before)}`,
    ...(leak.excerpt === undefined ? [] : [`> ${m(leak.excerpt)}`]),
    `After: ${leak.after.map(m).join(" ")}`,
    ...refused,
  ].join("\n\n");
}

function table({ target, failures, rows }: Grid): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [
    `${m(target)}\n`,
    line(["flow / failure", ...failures.map(m)]),
    line(["---", ...failures.map(() => "---")]),
    ...rows.map(({ flow, cells }) => line([m(flow), ...cells.map(({ text }) => m(text))])),
  ].join("\n");
}

export function toMarkdown(report: Report): string {
  return [
    `# ${m(report.headline)}`,
    `DyeTest morning report, ${m(report.name)}`,
    "## Your turn",
    turnList(report.turn),
    "## Leaks",
    ...(report.leaks.length ? report.leaks.map(section) : ["Nothing found."]),
    "## Flows by failures",
    ...(report.grids.length ? report.grids.map(table) : ["No plan was saved."]),
    "## What I could not check",
    list(report.unchecked.map(m)),
    "## Small print",
    list(report.facts.map(([label, value]) => `${m(label)}: ${m(value)}`)),
    "",
  ].join("\n\n");
}
