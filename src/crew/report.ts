/** The Reporter: report.html and report.md from what a night saved. Code only. */
import { join } from "node:path";
import { writeFileAtomic } from "../core/files.ts";
import { readSaved } from "./report-data.ts";
import { toHtml } from "./report-html.ts";
import { toMarkdown } from "./report-md.ts";
import { buildReport } from "./report-model.ts";

/** Writes both files in the night's folder and returns their paths. Safe to run again. */
export async function writeReport(dir: string): Promise<{ html: string; markdown: string }> {
  const report = buildReport(await readSaved(dir));
  const html = join(dir, "report.html");
  const markdown = join(dir, "report.md");
  await writeFileAtomic(html, toHtml(report));
  await writeFileAtomic(markdown, toMarkdown(report));
  return { html, markdown };
}
