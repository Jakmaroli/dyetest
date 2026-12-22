import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { slugOf, publish } from "../../src/crew/github.ts";
import { runFixes } from "../../src/crew/fixes.ts";
import { nightPaths } from "../../src/crew/records.ts";
import { readLeaks, saveLeaks } from "../../src/crew/triage.ts";
import { publishingTarget } from "./fake-publish.ts";
import { git, type Step } from "./fake-target.ts";

let target: Awaited<ReturnType<typeof publishingTarget>>;
afterEach(async () => {
  await target?.remove();
});

const FIX: Step = { write: { "leaks.txt": "" } };
const AGAIN: Step = { when: "last attempt was refused", write: { "b.txt": "again" } };

const only = async () => (await runFixes(target.options)).leaks[0]!;
const branches = () => git(target.remote, "for-each-ref", "--format=%(refname:short)").trim();
const commits = (branch: string) =>
  git(target.remote, "log", "--format=%H", `main..${branch}`).trim().split("\n");
const created = async () => (await target.gh()).filter((args) => args[1] === "create");

describe("publishing a fix", () => {
  it("pushes the branch, opens a draft and accepts the gate for that commit", async () => {
    target = await publishingTarget([FIX], { gates: ["OK"] });
    target.options.env["SONAR_TOKEN"] = "secret";
    const leak = await only();
    expect(leak.state).toBe("proven");
    expect(leak.pr).toBe("https://github.test/o/r/pull/1");
    expect(branches().split("\n")).toEqual([`dyetest/${leak.id}`, "main"]);
    const [create] = await created();
    expect(create).toContain("--draft");
    expect(create![create!.indexOf("--repo") + 1]).toBe("owner/remote");
    expect(target.asked[0]?.authorization).toBe("Bearer secret");
    const folder = nightPaths(target.dir).fix(leak.id);
    const gate = JSON.parse(await readFile(join(folder, "gate.json"), "utf8")) as object;
    expect(gate).toMatchObject({ pass: true, commit: commits(`dyetest/${leak.id}`)[0] });
    // Settled: nothing is asked or made again.
    await runFixes(target.options, leak.id);
    expect(await target.seen()).toHaveLength(1);
  });

  it("retries with SonarQube's reasons and adds a commit to the same branch", async () => {
    target = await publishingTarget([AGAIN, FIX], { gates: ["ERROR", "OK"] });
    const leak = await only();
    expect(leak.state).toBe("proven");
    expect(commits(`dyetest/${leak.id}`)).toHaveLength(2);
    expect(await created()).toHaveLength(1);
    const folder = nightPaths(target.dir).fix(leak.id);
    const brief = await readFile(join(folder, "attempt-2", "brief.md"), "utf8");
    expect(brief).toContain("new_violations is 2, limit 0");
    expect(brief).toContain("SonarQube new issue in app.py:3: Do not log this (python:S1)");
  });

  it("needs a human after two retries", async () => {
    target = await publishingTarget([FIX], { gates: ["ERROR"] });
    const leak = await only();
    expect(leak.state).toBe("needs-human");
    expect(leak.reason).toContain("quality gate failed");
    expect(await target.seen()).toHaveLength(3);
  });

  it.each([
    ["is of an old commit", "old", "gave no result for commit"],
    ["never arrives", "never", "gave no result for commit"],
    ["cannot be read", "down", "answered 503"],
  ] as const)("gives up when the analysis %s", async (_name, broken, reason) => {
    target = await publishingTarget([FIX], { gates: ["OK"], broken });
    const leak = await only();
    expect(leak.state).toBe("needs-human");
    expect(leak.reason).toContain(reason);
    expect(await target.seen()).toHaveLength(1);
    // Asked for again, it only reads SonarQube. The fix is not made a second time.
    delete target.sonar.broken;
    const again = await runFixes(target.options, leak.id);
    expect(again.leaks[0]?.state).toBe("proven");
    expect(await target.seen()).toHaveLength(1);
    expect(await created()).toHaveLength(1);
  });

  it("uses the pull request that is already there", async () => {
    target = await publishingTarget([FIX], { gates: ["OK"] });
    const { leaks } = await runFixes({ ...target.options, load: unpublished });
    const head = `dyetest/${leaks[0]!.id}`;
    await target.setPrs([{ number: 7, url: "https://github.test/o/r/pull/7", state: "OPEN", head }]);
    // A leak proven before it was published is published now, without Tirion.
    const again = await runFixes(target.options, leaks[0]!.id);
    expect(again.leaks[0]).toMatchObject({ state: "proven", pr: "https://github.test/o/r/pull/7" });
    expect(await created()).toHaveLength(0);
    expect(await target.seen()).toHaveLength(1);
  });

  it("publishes after a kill between the local gate and SonarQube", async () => {
    target = await publishingTarget([FIX], { gates: ["OK"] });
    const leak = await only();
    const attempt = join(nightPaths(target.dir).fix(leak.id), "attempt-1");
    const { rm } = await import("node:fs/promises");
    await rm(join(attempt, "gate.json"));
    await saveLeaks(target.dir, [{ ...leak, state: "fixing" }]);
    await runFixes(target.options);
    expect((await readLeaks(target.dir))![0]?.state).toBe("proven");
    expect(await target.seen()).toHaveLength(1);
    expect(await created()).toHaveLength(1);
  });

  it.each(["CLOSED", "MERGED"])("leaves a %s pull request alone", async (state) => {
    target = await publishingTarget([FIX], { gates: ["OK"] });
    const { leaks } = await runFixes({ ...target.options, load: unpublished });
    const head = `dyetest/${leaks[0]!.id}`;
    await target.setPrs([{ number: 7, url: "u", state, head }]);
    const again = await runFixes(target.options, leaks[0]!.id);
    expect(again.leaks[0]?.reason).toContain("already closed or merged");
    expect(await created()).toHaveLength(0);
  });

  it.each([
    ["the branch changed after the local gate", "is not what the local gate passed"],
    ["the remote branch has other commits", "could not be published"],
  ])("does not push when %s", async (name, reason) => {
    target = await publishingTarget([FIX], { gates: ["OK"] });
    const { leaks } = await runFixes({ ...target.options, load: unpublished });
    const branch = `dyetest/${leaks[0]!.id}`;
    const other = git(target.repo, "commit-tree", `${branch}^{tree}`, "-m", "other").trim();
    if (name.startsWith("the remote")) {
      git(target.repo, "push", "-q", target.remote, `${other}:refs/heads/${branch}`);
    } else {
      git(target.repo, "worktree", "remove", "--force", join(target.root, "trees", "one", leaks[0]!.id));
      git(target.repo, "branch", "-f", branch, "main");
    }
    const before = branches();
    const again = await runFixes(target.options, leaks[0]!.id);
    expect(again.leaks[0]?.reason).toContain(reason);
    expect(branches()).toBe(before);
    expect(await created()).toHaveLength(0);
  });

  it("does not retry a usage limit", async () => {
    const limit = { exit: 1, result: { error: "You have hit your usage limit" } };
    target = await publishingTarget([limit], { gates: ["OK"] });
    const leak = await only();
    expect(leak.waiting).toContain("usage limit");
    expect(await target.seen()).toHaveLength(1);
    expect(branches()).toBe("main");
  });

  it("will not push a branch that is not ours", () => {
    const request = { tree: ".", remote: "o/r", branch: "main", title: "t", body: "b", env: {} };
    expect(() => publish(request)).toThrow("Not our branch");
  });

  it.each([
    "https://github.com/o/r.git",
    "https://github.com/o/r",
    "git@github.com:o/r.git",
    "https://github.com/o/r.git//",
  ])("reads the repository from %s", (remote) => {
    expect(slugOf(remote)).toBe("o/r");
    expect(() => slugOf("r")).toThrow("Not a repository");
  });
});

function unpublished() {
  const pack = { ...target.pack };
  delete (pack as { remote?: string }).remote;
  delete (pack as { sonarProjectKey?: string }).sonarProjectKey;
  return Promise.resolve(pack);
}
