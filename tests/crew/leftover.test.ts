import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTirion } from "../../src/crew/tirion.ts";
import { programOn } from "../../src/core/paths.ts";
import { saveOwner, stopTirion } from "../../src/crew/leftover.ts";
import { parseTarget } from "../../src/drive/target.ts";
import { writeFileAtomic } from "../../src/core/files.ts";

let dir: string;
const children: ChildProcess[] = [];
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dyetest-left-"));
});
afterEach(async () => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  await rm(dir, { recursive: true, force: true });
});

/** A process with Tirion's kind of command line. It starts one of its own and stays. */
async function running(tree: string, fixes: string, code = "") {
  const script = `${code};
    const child = require("node:child_process")
      .spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    console.log(child.pid);
    setInterval(() => {}, 1000);`;
  const args = ["--cd", tree, "--result-file", join(fixes, "result.json")];
  const child = spawn(process.execPath, ["-e", script, "--", "x", ...args], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  children.push(child);
  const inner = await new Promise<number>((done) =>
    child.stdout?.once("data", (data: Buffer) => done(Number(data.toString()))),
  );
  return { child, pid: child.pid ?? 0, inner };
}

describe("stopTirion", () => {
  it.each(["", 'process.on("SIGTERM", () => {})'])(
    "stops our run and what it started %s",
    async (code) => {
      const fixes = join(dir, "fixes");
      const tree = join(dir, "tree");
      const ours = await running(tree, fixes, code);
      const gone = new Promise((done) => ours.child.once("exit", done));
      const stopped = await stopTirion(tree, fixes);
      expect(stopped.sort()).toEqual([ours.pid, ours.inner].sort());
      await gone;
    },
    15_000,
  );

  it("leaves another night's run and another worktree's run", async () => {
    const fixes = join(dir, "fixes");
    const tree = join(dir, "tree");
    const night = await running(tree, join(dir, "other"));
    const work = await running(join(dir, "tree-two"), fixes);
    expect(await stopTirion(tree, fixes)).toEqual([]);
    for (const { pid, inner } of [night, work]) {
      expect(process.kill(pid, 0)).toBe(true);
      process.kill(inner, "SIGKILL");
    }
  });

  it("refuses while the night that started it is alive", async () => {
    const fixes = join(dir, "fixes");
    const tree = join(dir, "tree");
    const ours = await running(tree, fixes);
    await saveOwner(fixes);
    // Our own id is a restart in this process. Another live one is a second night.
    const owner = JSON.stringify({ owner: process.ppid });
    await writeFileAtomic(join(fixes, "owner.json"), owner);
    await expect(stopTirion(tree, fixes)).rejects.toThrow("still fixing");
    expect(process.kill(ours.pid, 0)).toBe(true);
    process.kill(ours.inner, "SIGKILL");
  });
});

describe("a run started the way a night starts it", () => {
  it("is found by its command line and stopped", async () => {
    const tree = join(dir, "tree");
    const attempt = join(dir, "fixes", "leak", "attempt-1");
    await mkdir(tree, { recursive: true });
    await mkdir(attempt, { recursive: true });
    await writeFile(join(dir, "tirion"), "#!/bin/sh\nsleep 60\n", { mode: 0o755 });
    await writeFile(join(attempt, "brief.md"), "brief");
    vi.stubEnv("OMEGA_HOME", join(dir, "omega"));
    const env = { PATH: `${dir}:/usr/bin:/bin`, HOME: dir };
    const sessions = join(dir, "fixes", "subagents.json");
    const run = runTirion({ leak: "leak", tree, attempt, sessions, env });
    let stopped: number[] = [];
    while (stopped.length === 0) {
      await sleep(100);
      stopped = await stopTirion(tree, join(dir, "fixes"));
    }
    expect((await run).stopped).toContain("Tirion exited");
    vi.unstubAllEnvs();
  }, 30_000);
});

describe("programOn", () => {
  it("gives a full path and says when a program is missing", () => {
    expect(programOn("sh", `relative:/nowhere:/bin`)).toBe("/bin/sh");
    expect(() => programOn("sh", "bin")).toThrow("not on PATH");
    expect(() => programOn("sh")).toThrow("not on PATH");
  });
});

describe("target.yaml", () => {
  it("needs the remote and the Sonar project together", async () => {
    const { readFile } = await import("node:fs/promises");
    const yaml = await readFile("targets/boldidi/target.yaml", "utf8");
    expect(parseTarget(yaml).sonarProjectKey).toBe("Jakmaroli_boldidi-dyetest-target");
    expect(() => parseTarget(yaml.replace(/^sonarProjectKey:.*$/m, ""))).toThrow(
      "sonarProjectKey must be text",
    );
  });
});
