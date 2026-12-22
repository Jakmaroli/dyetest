/** Why the Gatekeeper refuses a diff before anything is run. */
import type { Change } from "./worktree.ts";

const MAX_FILES = 6;

const CI_OR_SONAR =
  /(^|\/)(\.github|\.circleci|\.buildkite)\/|(^|\/)(\.gitlab-ci\.yml|azure-pipelines\.yml|Jenkinsfile|sonar-project\.properties|\.sonarcloud\.properties)$|(^|\/)\.sonar/i;

const TEST_FILE = /(^|\/)(tests?|__tests__)\/|(^|\/)test_[^/]*\.py$|_test\.py$|\.(test|spec)\./;

const TEST_NAME = /(?:^\s*(?:async\s+)?def (test\w*))|(?:\b(?:it|test)\(\s*["'`]([^"'`]+))/;

const SKIP =
  /mark\.(skip|skipif|xfail)\b|pytest\.(skip|xfail|importorskip)\(|unittest\.(skip|expectedFailure)|\b(it|test|describe)\.(skip|skipIf|only|todo)\b|\bxit\(|collect_ignore|--deselect|--ignore=/;

/** The tests named on the diff's lines that start with `sign`. */
function named(lines: string[], sign: "+" | "-"): string[] {
  return lines
    .filter((line) => line.startsWith(sign))
    .flatMap((line) => {
      const match = TEST_NAME.exec(line.slice(1));
      return match ? [match[1] ?? match[2] ?? ""] : [];
    });
}

/** A name removed more often than it is added again is a test that is gone. */
function removedTests(lines: string[]): string[] {
  const added = named(lines, "+");
  return named(lines, "-").filter((name) => {
    const index = added.indexOf(name);
    if (index >= 0) added.splice(index, 1);
    return index < 0;
  });
}

export function diffRefusals(files: Change[], diff: string): string[] {
  if (files.length === 0) return ["The diff is empty"];
  const lines = diff.split("\n").filter((line) => !/^(\+\+\+|---) /.test(line));
  const added = lines.filter((line) => line.startsWith("+"));
  const deleted = files.filter(({ status, path }) => status === "D" && TEST_FILE.test(path));
  return [
    ...(files.length > MAX_FILES
      ? [`The diff touches ${files.length} files, more than ${MAX_FILES}`]
      : []),
    ...files
      .filter(({ path }) => CI_OR_SONAR.test(path))
      .map(({ path }) => `It edits CI or Sonar settings: ${path}`),
    ...(added.some((line) => line.includes("NOSONAR")) ? ["It adds NOSONAR"] : []),
    ...deleted.map(({ path }) => `It removes a test file: ${path}`),
    ...removedTests(lines).map((name) => `It removes a test: ${name}`),
    ...added
      .filter((line) => SKIP.test(line))
      .map((line) => `It skips tests: ${line.slice(1).trim().slice(0, 80)}`),
  ];
}
