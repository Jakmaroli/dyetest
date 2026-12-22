import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendRecord } from "../../src/core/ledger.ts";
import { logEvent } from "../../src/core/log.ts";
import type { CaseResult, Leak } from "../../src/core/types.ts";
import { plainGroups, toLeak } from "../../src/crew/groups.ts";
import { runNight } from "../../src/crew/night.ts";
import { nightPaths } from "../../src/crew/records.ts";
import { writeReport } from "../../src/crew/report.ts";
import { saveLeaks } from "../../src/crew/triage.ts";
import { hit, leakyResult } from "./leaky.ts";
import { messages, nightPack } from "./night-pack.ts";

let root: string;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dyetest-report-"));
  dir = join(root, "one");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const JOB = "boldidi.visit_confirm.llm_down";
const EN = `${JOB}.english.en`;
const HI = `${JOB}.english.hi`;
const PR = "https://github.test/o/r/pull/1";

const clean = (caseId: string): CaseResult => ({ ...leakyResult(caseId), status: "clean" });

function log(role: string, message: string, minute = 0) {
  logEvent(nightPaths(dir).log, role, message, new Date(Date.UTC(2026, 0, 1, 3, minute)));
}

async function night(results: CaseResult[], finished = true, cases = [EN, HI]) {
  log("night", "start hours=0 cases already done=0");
  const jobs = [{ id: JOB, target: "boldidi", slow: false, cases }];
  await mkdir(dir, { recursive: true });
  await writeFile(nightPaths(dir).plan, JSON.stringify({ targets: ["boldidi"], jobs }));
  for (const result of results) appendRecord(nightPaths(dir).cases, result);
  if (finished) log("night", "done cases=2 passes=1 jobs failed=0", 5);
}

async function attempt(leak: Leak, number: number, verdict?: object, micros?: number) {
  const folder = join(nightPaths(dir).fix(leak.id), `attempt-${number}`);
  await mkdir(folder, { recursive: true });
  if (verdict) await writeFile(join(folder, "gate.json"), JSON.stringify(verdict));
  const usage = { turn: { estimated_usd_micros: micros } };
  const result = micros === undefined ? "{half" : JSON.stringify({ usage });
  await writeFile(join(folder, "tirion-result.json"), result);
}

async function report() {
  const paths = await writeReport(dir);
  return {
    html: await readFile(paths.html, "utf8"),
    md: await readFile(paths.markdown, "utf8"),
  };
}

const leaked = [leakyResult(EN, hit("log", "log/stdout.log")), clean(HI)];
const theLeak = () => toLeak("one", plainGroups(leaked));

describe("the morning report", () => {
  it("shows a fixed leak with its pull request, refused attempts and cost", async () => {
    await night(leaked);
    const leak: Leak = { ...theLeak(), state: "proven", pr: PR };
    await saveLeaks(dir, [leak]);
    await attempt(leak, 1, { pass: false, reasons: ["The diff is empty"], casesRun: 0 }, 200_000);
    await attempt(leak, 2, { pass: true, reasons: [], casesRun: 14 }, 110_000);
    await attempt(leak, 3);
    appendRecord(nightPaths(dir).cases, clean(`${EN}~2`));
    const { html, md } = await report();
    expect(html).toContain("Data leaked in 1 place: 1 fixed and proven, 0 need you.");
    expect(html).toContain(`<a href="${PR}">`);
    expect(html).toContain("Review the fix for");
    expect(html).toContain("Attempt 1 was refused:</p><ul><li>The diff is empty");
    expect(html).toContain("14 cases ran in all");
    expect(html).toContain("ran 1 case of these again with new dye: 0 showed it");
    expect(html).toContain("About $0.31, Tirion&#39;s own estimate, from 2 of 3 attempts");
    expect(html).toContain('<td class="leak">1 leaked</td>');
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).not.toMatch(/<script|<link|@import|url\(|gradient/);
    expect(md).toContain(`[pull request](${PR})`);
    expect(md).toContain("Attempt 1 was refused");
  });

  it("puts a leak that needs a person first, and escapes what it shows", async () => {
    const nasty = { ...hit("log", "log/stdout.log"), excerpt: "<img src=x>\u0000 [a](b) `c`" };
    await night([leakyResult(EN, nasty), clean(HI)]);
    const found = toLeak("one", plainGroups([leakyResult(EN, nasty)]), "<b>title</b>");
    const reason = `<script>alert(1)</script> ${"x".repeat(400)}`;
    await saveLeaks(dir, [{ ...found, state: "needs-human", reason, pr: "javascript:alert(1)" }]);
    const { html, md } = await report();
    expect(html).toContain("0 fixed and proven, 1 needs you.");
    expect(html.indexOf("Your turn")).toBeLessThan(html.indexOf("<article"));
    for (const raw of ["<img", "<script", "<b>", 'href="javascript', "\u0000"]) {
      expect(html).not.toContain(raw);
    }
    expect(html).toContain("&lt;img src=x&gt;");
    expect(html).toContain("…");
    for (const raw of ["<img", "<script", "<b>", "](javascript", " [a](b)"]) {
      expect(md).not.toContain(raw);
    }
  });

  it("says nothing was found", async () => {
    await night([clean(EN), clean(HI)]);
    const { html, md } = await report();
    expect(html).toContain("Nothing found: 2 cases ran");
    expect(html).toContain("Nothing for you to decide.");
    expect(html).toContain('<td class="clean">clean</td>');
    expect(html).toContain("Model cost: Tirion reported none");
    expect(md).toContain("Nothing found.");
  });

  it("does not call an unfinished night clean", async () => {
    await night([clean(EN)], false);
    log("night", "start hours=0 cases already done=1 (restart)", 2);
    log("night", `job=${JOB} FAILED the app did not start`, 3);
    log("triage", "model unavailable or reply invalid, using plain grouping: no key", 3);
    const { html } = await report();
    expect(html).toContain("This night has not finished. Nothing found in 1 case, but 1");
    expect(html).toContain("1 planned case did not run.");
    expect(html).toContain("the app did not start");
    expect(html).toContain("grouping model did not work");
    expect(html).toContain("Restarts: 1, at 2026-01-01 03:02 UTC");
    expect(html).toContain("Last log line");
    expect(html).toContain('<td class="unknown">not run</td>');
  });

  it("says nothing is known before any case has run", async () => {
    log("night", "start hours=0 cases already done=0");
    const { html } = await report();
    expect(html).toContain("No case has run, so nothing is known yet.");
    expect(html).toContain("No plan was saved.");
  });

  it("counts leaks that were never grouped, and errors", async () => {
    const failed: CaseResult = { ...clean(HI), status: "error", error: "timed out" };
    await night([leakyResult(EN, hit("files", "data/audio/<id>.wav", "clip")), failed]);
    const { html } = await report();
    expect(html).toContain("Data leaked in 1 place: 0 fixed and proven, 0 need you, 1 not fixed");
    expect(html).toContain("The voice recording itself was there");
    expect(html).not.toContain("<pre>");
    expect(html).toContain("Error: timed out");
  });

  it("asks a person about recordings kept by unconfirmed drafts, not as a leak", async () => {
    await night([{ ...clean(EN), draftClip: "data/audio/<id>.wav" }, clean(HI)]);
    const { html } = await report();
    expect(html).toContain("Nothing found");
    expect(html).toContain("Decide how long to keep the voice recording");
    expect(html).toContain("1 case left one on the server");
  });

  it("is written when a night ends, and failing to write it changes nothing", async () => {
    const pack = await nightPack();
    const options = {
      name: "one",
      targets: ["boldidi"],
      only: "boldidi.signup.none",
      hours: 0,
      runsDir: root,
      workDir: join(root, "work"),
      env: { BOLDIDI_DIR: root },
      load: () => Promise.resolve(pack),
      runCase: (_pack: unknown, caseId: string) => Promise.resolve(clean(caseId)),
    };
    expect(await runNight(options)).toBe(0);
    expect(await readFile(join(dir, "report.md"), "utf8")).toContain("Nothing found");
    await rm(join(dir, "report.html"));
    await mkdir(join(dir, "report.html"));
    expect(await runNight(options)).toBe(0);
    expect(messages(dir).at(-1)).toContain("[night] report FAILED");
  });
});
