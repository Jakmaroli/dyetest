/**
 * A tiny target repository, a fake case runner that "leaks" whatever its leaks.txt names,
 * and a fake tirion on a PATH of its own.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { vi } from "vitest";
import { appendRecord } from "../../src/core/ledger.ts";
import type { CaseResult } from "../../src/core/types.ts";
import type { CaseOptions } from "../../src/drive/case.ts";
import { parseCaseId, type TargetPack } from "../../src/drive/target.ts";
import type { FixOptions } from "../../src/crew/fixes.ts";
import { nightPaths } from "../../src/crew/records.ts";
import { fakePack } from "../drive/fake-pack.ts";
import { hit, leakyResult } from "./leaky.ts";

const FAKE_TIRION = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const after = (flag) => args[args.indexOf(flag) + 1];
const plan = JSON.parse(fs.readFileSync(path.join(__dirname, "plan.json"), "utf8"));
fs.appendFileSync(path.join(__dirname, "seen.jsonl"),
  JSON.stringify({ args, env: process.env, cwd: process.cwd() }) + "\\n");
const brief = fs.readFileSync(after("--prompt").slice(1), "utf8");
const step = plan.find((one) => brief.includes(one.when ?? "")) ?? {};
for (const [file, text] of Object.entries(step.write ?? {})) {
  fs.mkdirSync(path.dirname(path.join(after("--cd"), file)), { recursive: true });
  fs.writeFileSync(path.join(after("--cd"), file), text);
}
if (step.result !== null) {
  fs.writeFileSync(after("--result-file"),
    JSON.stringify(step.result ?? { exit_classification: "success" }));
}
if (step.stderr) process.stderr.write(step.stderr);
process.exitCode = step.exit ?? 0;
`;

export interface Step {
  /** Used when the brief has this text in it. */
  when?: string;
  write?: Record<string, string>;
  result?: object | null;
  stderr?: string;
  exit?: number;
}

const FILES: Record<string, Parameters<typeof hit>> = {
  log: ["log", "log/stdout.log"],
  files: ["files", "data/audio/<id>.wav", "clip"],
  response: ["response", "response/visit.json"],
};

/** Leaks, for `llm_down` cases, each place that leaks.txt in the code names. */
export async function fakeCase(
  pack: TargetPack,
  caseId: string,
  { codeDir }: CaseOptions,
): Promise<CaseResult> {
  const { failure } = parseCaseId(pack, caseId);
  const read = (name: string) => readFile(join(codeDir, name), "utf8").catch(() => "");
  const places = (await read("leaks.txt")).split(/\s+/).filter(Boolean);
  const always = (await read("always.txt")).split(/\s+/).filter(Boolean);
  const names = [...(failure === "llm_down" ? places : []), ...always];
  const result = leakyResult(caseId, ...names.map((name) => hit(...FILES[name]!)));
  return existsSync(join(codeDir, "broken"))
    ? { ...result, status: "error", error: "the app did not start" }
    : result;
}

export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** A night whose first pass found the log and clip leaks in two cases. */
export async function fakeTarget(plan: Step[], leaking = "log\nfiles\n") {
  const root = await mkdtemp(join(tmpdir(), "dyetest-fix-"));
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  const dir = join(root, "runs", "one");
  await mkdir(join(repo, "tests"), { recursive: true });
  await mkdir(bin);

  await writeFile(join(repo, "leaks.txt"), leaking);
  await writeFile(join(repo, "tests", "test_app.py"), "def test_works():\n    pass\n");
  // The target's tests fail when this file is there.
  await writeFile(join(repo, "run-tests.sh"), "test ! -e fails\n");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "user.email", "test@example.invalid");
  git(repo, "config", "commit.gpgsign", "false");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "start");

  await writeFile(join(bin, "tirion"), FAKE_TIRION);
  await chmod(join(bin, "tirion"), 0o755);
  await writeFile(join(bin, "package.json"), '{"type":"commonjs"}');
  const setPlan = (steps: Step[]) => writeFile(join(bin, "plan.json"), JSON.stringify(steps));
  await setPlan(plan);

  const base = await fakePack();
  const pack: TargetPack = {
    ...base,
    flows: ["visit_confirm"],
    failureFlows: ["visit_confirm"],
    failures: ["none", "llm_down"],
    shapes: ["english"],
    languages: ["en", "hi"],
    test: ["/bin/sh", "run-tests.sh"],
  };
  for (const language of pack.languages) {
    const caseId = `boldidi.visit_confirm.llm_down.english.${language}`;
    const found = await fakeCase(pack, caseId, { codeDir: repo, workDir: root });
    appendRecord(nightPaths(dir).cases, found);
  }

  const options: FixOptions = {
    name: "one",
    runsDir: join(root, "runs"),
    workDir: join(root, "work"),
    env: {
      PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
      HOME: root,
      USER: "tester",
      SONAR_TOKEN: "secret",
      GEMINI_API_KEY: "secret",
      GITHUB_TOKEN: "secret",
      BOLDIDI_DIR: repo,
      DYETEST_WORKTREES: join(root, "trees"),
    },
    load: () => Promise.resolve(pack),
    runCase: fakeCase,
  };
  const seen = async () =>
    (await readFile(join(bin, "seen.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { args: string[]; env: object; cwd: string });
  // Omega keeps the key of its session store here, not in the real home.
  vi.stubEnv("OMEGA_HOME", join(root, "omega"));
  const remove = async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  };
  return { root, repo, dir, pack, options, seen, setPlan, remove };
}
