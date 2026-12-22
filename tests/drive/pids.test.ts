import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startApp } from "../../src/drive/app.ts";
import { MARK, isOurs, saveApp, stopLeftover } from "../../src/drive/pids.ts";
import { fakePack } from "./fake-pack.ts";

let dir: string;
let file: string;
const children: ChildProcess[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dyetest-pid-"));
  file = join(dir, "app.json");
});

afterEach(async () => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
  await rm(dir, { recursive: true, force: true });
});

/** A process that waits, marked with `token`. Resolves once it is running. */
async function sleeper(token: string, code = "") {
  const script = `${code};console.log("up");setInterval(() => {}, 1000)`;
  const env = { ...process.env, [MARK]: token };
  const child = spawn(process.execPath, ["-e", script], { env, stdio: ["ignore", "pipe", "ignore"] });
  children.push(child);
  await new Promise((done) => child.stdout?.once("data", done));
  return { child, pid: child.pid ?? 0 };
}

const DEAD_OWNER = 2 ** 22 + 1;

describe("isOurs", () => {
  it.each(["/proc", "/no-proc"])("knows its mark, reading %s", async (proc) => {
    const { pid } = await sleeper("abc");
    expect(isOurs(pid, "abc", proc)).toBe(true);
    expect(isOurs(pid, "abd", proc)).toBe(false);
    expect(isOurs(DEAD_OWNER, "abc", proc)).toBe(false);
  });
});

describe("stopLeftover", () => {
  it.each(["", 'process.on("SIGTERM", () => {})'])(
    "stops our app left behind %s",
    async (code) => {
      const { child, pid } = await sleeper("abc", code);
      const ended = new Promise((done) => child.once("exit", done));
      saveApp(file, { pid, token: "abc", owner: DEAD_OWNER });
      expect(await stopLeftover(file)).toBe(pid);
      await ended;
      expect(existsSync(file)).toBe(false);
    },
    10_000,
  );

  it("leaves a process that is not ours", async () => {
    const { pid } = await sleeper("someone-else");
    saveApp(file, { pid, token: "abc", owner: DEAD_OWNER });
    expect(await stopLeftover(file)).toBeUndefined();
    expect(process.kill(pid, 0)).toBe(true);
    expect(existsSync(file)).toBe(false);
  });

  it("refuses while the run that owns the app is alive", async () => {
    const owner = await sleeper("owner");
    const { pid } = await sleeper("abc");
    saveApp(file, { pid, token: "abc", owner: owner.pid });
    await expect(stopLeftover(file)).rejects.toThrow("still running");
    expect(process.kill(pid, 0)).toBe(true);
  });

  it("does nothing without a saved id", async () => {
    expect(await stopLeftover(file)).toBeUndefined();
  });
});

describe("an app's saved id", () => {
  it("is there while the app runs, and gone once it stops", async () => {
    const options = { codeDir: dir, caseDir: dir, stubUrl: "http://127.0.0.1:1", pidFile: file };
    const app = await startApp(await fakePack(), options);
    const saved = JSON.parse(await readFile(file, "utf8")) as { pid: number; token: string };
    expect(saved.pid).toBe(app.pid);
    expect(isOurs(saved.pid, saved.token)).toBe(true);
    await app.stop();
    expect(existsSync(file)).toBe(false);
  });
});
