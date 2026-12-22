import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { diffRefusals } from "../../src/crew/diff-rules.ts";
import { runFixes } from "../../src/crew/fixes.ts";
import { testCommand } from "../../src/crew/gate.ts";
import { nightPaths } from "../../src/crew/records.ts";
import type { Change } from "../../src/crew/worktree.ts";
import { fakeTarget, type Step } from "./fake-target.ts";

const changed = (...paths: string[]): Change[] => paths.map((path) => ({ status: "M", path }));

describe("diffRefusals", () => {
  it("accepts a small fix with a test", () => {
    const diff = "+++ b/tests/test_app.py\n+def test_new():\n-    log(body)\n+    log(status)";
    expect(diffRefusals(changed("app.py", "tests/test_app.py"), diff)).toEqual([]);
  });

  it("accepts a test that only moved", () => {
    const diff = "-def test_a():\n+def test_a():\n-  it('b', f)\n+    it('b', f)";
    expect(diffRefusals(changed("tests/test_app.py"), diff)).toEqual([]);
  });

  it("refuses an empty diff", () => {
    expect(diffRefusals([], "")).toEqual(["The diff is empty"]);
  });

  it("refuses more than 6 files", () => {
    const files = changed("a", "b", "c", "d", "e", "f", "g");
    expect(diffRefusals(files, "")).toEqual(["The diff touches 7 files, more than 6"]);
  });

  it.each([
    ".github/workflows/ci.yml",
    ".gitlab-ci.yml",
    ".circleci/config.yml",
    "Jenkinsfile",
    "sonar-project.properties",
    "web/.sonarcloud.properties",
  ])("refuses an edit to %s", (path) => {
    expect(diffRefusals(changed(path), "")).toEqual([`It edits CI or Sonar settings: ${path}`]);
  });

  it("refuses NOSONAR", () => {
    expect(diffRefusals(changed("app.py"), "+x = 1  # NOSONAR")).toEqual(["It adds NOSONAR"]);
  });

  it("refuses a deleted test file", () => {
    const files = [{ status: "D", path: "backend/tests/test_auth.py" }];
    expect(diffRefusals(files, "")).toEqual([
      "It removes a test file: backend/tests/test_auth.py",
    ]);
  });

  it.each(["-def test_old():", "-    async def test_old(client):", '-  it("test_old", () => {'])(
    "refuses the removed test %s",
    (line) => {
      expect(diffRefusals(changed("t.py"), line)).toEqual(["It removes a test: test_old"]);
    },
  );

  it.each([
    "+@pytest.mark.skip(reason='later')",
    "+@pytest.mark.xfail",
    "+    pytest.skip('later')",
    "+@unittest.skip",
    "+it.skip('a', f)",
    "+test.only('a', f)",
    '+collect_ignore = ["test_auth.py"]',
    '+addopts = "--deselect tests/test_a.py"',
  ])("refuses the skip in %s", (line) => {
    expect(diffRefusals(changed("t.py"), line)[0]).toContain("It skips tests");
  });
});

describe("the gate on a real worktree", () => {
  let target: Awaited<ReturnType<typeof fakeTarget>>;
  afterEach(async () => {
    await target.remove();
  });

  /** The verdict on one step's fix of the log leak. */
  async function judged(step: Step) {
    target = await fakeTarget([step]);
    const { leaks } = await runFixes(target.options);
    const leak = leaks.find(({ place }) => place === "log")!;
    return { leak, folder: nightPaths(target.dir).fix(leak.id) };
  }

  it.each<[string, Step, string]>([
    ["changes nothing", {}, "The diff is empty"],
    ["leaves the leak", { write: { "a.txt": "a" } }, "still leaks: child in log"],
    [
      "adds another leak",
      { write: { "leaks.txt": "files response" } },
      "has a new leak: child in response",
    ],
    ["stops the app working", { write: { "leaks.txt": "files", broken: "" } }, "could not run"],
    [
      "breaks the target's tests",
      { write: { "leaks.txt": "files", fails: "" } },
      "The target's tests failed",
    ],
    [
      "makes a clean case of the flow leak",
      { write: { "leaks.txt": "files", "always.txt": "response" } },
      "has a new leak",
    ],
  ])("refuses a fix that %s", async (_name, step, reason) => {
    const { leak, folder } = await judged(step);
    expect(leak.state).toBe("needs-human");
    expect(leak.reason).toContain(reason);
    expect(existsSync(join(folder, "attempt-1", "diff.patch"))).toBe(true);
  });

  it("runs the other quick cases of the flow too", async () => {
    const { leak, folder } = await judged({ write: { "leaks.txt": "files" } });
    expect(leak.state).toBe("proven");
    const verdict = await import("node:fs/promises").then((fs) =>
      fs.readFile(join(folder, "gate.json"), "utf8"),
    );
    // Two leaking cases, then the two cases without a failure.
    expect(JSON.parse(verdict)).toEqual({ pass: true, reasons: [], casesRun: 4, try: 1 });
  });

  it("refuses when the target has no test command", async () => {
    target = await fakeTarget([{ write: { "leaks.txt": "files" } }]);
    const pack = { ...target.pack };
    delete pack.test;
    const { leaks } = await runFixes({ ...target.options, load: () => Promise.resolve(pack) });
    expect(leaks[0]?.reason).toBe("target.yaml names no test command");
  });

  it("finds the test program inside the target", () => {
    const pack = { test: [".venv/bin/python", "-m", "pytest"] } as Parameters<
      typeof testCommand
    >[0];
    expect(testCommand(pack, "/app")).toEqual(["/app/.venv/bin/python", "-m", "pytest"]);
  });
});
