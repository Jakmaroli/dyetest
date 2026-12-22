/** The report as one HTML file: no scripts and nothing fetched. All text is escaped. */
import type { LeakView, Turn } from "./report-leaks.ts";
import type { Grid, Report } from "./report-model.ts";

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Control characters and text-direction overrides become spaces. */
export const clean = (text: string) => text.replaceAll(/[\p{Cc}\p{Bidi_Control}]+/gu, " ");

export const escapeHtml = (text: string) =>
  clean(text).replaceAll(/[&<>"']/g, (char) => ENTITIES[char] ?? char);

const e = escapeHtml;

const STYLE = `
:root { color-scheme: light dark; --ink: #1d1d1b; --soft: #5f5e59; --paper: #fbfaf7;
  --line: #deddd6; --good: #1e6b3a; --bad: #a12b23; --wait: #7a5a00;
  --good-bg: #e3f0e6; --bad-bg: #f7e1de; }
@media (prefers-color-scheme: dark) {
  :root { --ink: #e8e6e0; --soft: #a6a49c; --paper: #161614; --line: #34342f;
    --good: #84c99a; --bad: #f09a90; --wait: #e0bd5c; --good-bg: #1c3324; --bad-bg: #40211e; }
}
body { margin: 0 auto; padding: 1.25rem 1rem 3rem; max-width: 42rem; background: var(--paper);
  color: var(--ink); font: 1rem/1.55 system-ui, sans-serif; overflow-wrap: anywhere; }
h1 { font-size: 1.45rem; line-height: 1.3; margin: 0.25rem 0 1.5rem; }
h2 { font-size: 1.1rem; margin: 2rem 0 0.75rem; border-bottom: 1px solid var(--line); }
h3 { font-size: 1rem; margin: 0; }
a { color: inherit; }
p, ul, pre { margin: 0.4rem 0; }
ul { padding-left: 1.2rem; }
pre { white-space: pre-wrap; background: var(--line); padding: 0.5rem 0.75rem; font-size: 0.85rem; }
article { border-left: 3px solid var(--line); padding-left: 0.8rem; margin: 1.25rem 0; }
article.good { border-color: var(--good); } article.good .state { color: var(--good); }
article.bad { border-color: var(--bad); } article.bad .state { color: var(--bad); }
article.wait { border-color: var(--wait); } article.wait .state { color: var(--wait); }
.state { font-weight: 600; } .soft, footer { color: var(--soft); }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; font-size: 0.8rem; }
th, td { border: 1px solid var(--line); padding: 0.3rem 0.45rem; text-align: left;
  white-space: nowrap; }
td.leak { background: var(--bad-bg); color: var(--bad); font-weight: 600; }
td.clean { background: var(--good-bg); color: var(--good); }
td.unknown { color: var(--soft); }
`;

function link(url: string | undefined): string {
  if (url === undefined) return "";
  if (!url.startsWith("https://")) return `<p>${e(url)}</p>`;
  return `<p><a href="${e(url)}">${e(url)}</a></p>`;
}

const items = (lines: string[]) => `<ul>${lines.map((line) => `<li>${line}</li>`).join("")}</ul>`;

function turnList(turn: Turn[]): string {
  if (turn.length === 0) return "<p>Nothing for you to decide.</p>";
  return items(turn.map(({ text, pr }) => `${e(text)}${link(pr)}`));
}

function refusals({ refused }: LeakView): string {
  return refused
    .map(
      ({ attempt, reasons }) =>
        `<p class="soft">Attempt ${attempt} was refused:</p>${items(reasons.map(e))}`,
    )
    .join("");
}

function card(leak: LeakView): string {
  const excerpt = leak.excerpt === undefined ? "" : `<pre>${e(leak.excerpt)}</pre>`;
  return `<article class="${leak.tone}">
<h3>${e(leak.title)}</h3>
<p class="state">${e(leak.state)}</p>
<p>${e(leak.person)} <span class="soft">(made up)</span></p>
<p class="soft">${e(leak.where)}</p>
<p><strong>Before.</strong> ${e(leak.before)}</p>
${excerpt}
<p><strong>After.</strong> ${leak.after.map(e).join(" ")}</p>
${link(leak.pr)}
${refusals(leak)}
</article>`;
}

function table({ target, failures, rows }: Grid): string {
  const head = failures.map((failure) => `<th>${e(failure)}</th>`).join("");
  const body = rows
    .map(({ flow, cells }) => {
      const tds = cells.map(({ tone, text }) => `<td class="${tone}">${e(text)}</td>`);
      return `<tr><th>${e(flow)}</th>${tds.join("")}</tr>`;
    })
    .join("");
  return `<p>${e(target)}</p><div class="scroll"><table>
<tr><th>flow / failure</th>${head}</tr>${body}</table></div>`;
}

export function toHtml(report: Report): string {
  const leaks = report.leaks.length ? report.leaks.map(card).join("\n") : "<p>Nothing found.</p>";
  const grids = report.grids.length ? report.grids.map(table).join("") : "<p>No plan was saved.</p>";
  const facts = report.facts.map(([label, value]) => `${e(label)}: ${e(value)}`);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>DyeTest: ${e(report.name)}</title>
<style>${STYLE}</style>
</head>
<body>
<p class="soft">DyeTest morning report, ${e(report.name)}</p>
<h1>${e(report.headline)}</h1>
<h2>Your turn</h2>
${turnList(report.turn)}
<h2>Leaks</h2>
${leaks}
<h2>Flows by failures</h2>
${grids}
<h2>What I could not check</h2>
${items(report.unchecked.map(e))}
<footer><h2>Small print</h2>${items(facts)}</footer>
</body>
</html>
`;
}
