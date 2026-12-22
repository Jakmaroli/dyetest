import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { capture, startApp } from "../../src/drive/app.ts";
import { plant } from "../core/planted.ts";
import { fakePack } from "./fake-pack.ts";

const pack = await fakePack();
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dyetest-app-"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const options = () => ({ codeDir: dir, caseDir: dir, stubUrl: "http://127.0.0.1:1" });
const alive = (pid = 0) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe("startApp", () => {
  it("waits until ready, captures output and stops the process", async () => {
    vi.stubEnv("SONAR_TOKEN", "not-for-the-target");
    const app = await startApp(pack, options());
    expect((await fetch(`${app.url}${pack.ready}`)).status).toBe(200);
    await app.stop();
    await app.stop();
    expect(alive(app.pid)).toBe(false);
    expect(await readFile(join(dir, "log", "stdout.log"), "utf8")).toBe("started with token=\n");
  });

  it.each([
    [["no-such-program"], "stopped before it was ready: spawn"],
    [[process.execPath, "-e", "process.exit(3)"], "stopped before it was ready"],
    [[process.execPath, "-e", "setInterval(() => {}, 1000)"], "was not ready in time"],
  ])("says why %j did not start", async (command, message) => {
    const broken = startApp({ ...pack, command }, { ...options(), readyMs: 500 });
    await expect(broken).rejects.toThrow(message);
  });

  it("runs a program named by its path inside the code folder", async () => {
    const broken = startApp({ ...pack, command: ["./missing"] }, options());
    await expect(broken).rejects.toThrow(`${dir}/missing`);
  });
});

describe("capture", () => {
  it("sorts files into their places", async () => {
    const names = ["log/stdout.log", "outgoing/stt-1", "response/1-signup"];
    const data = ["data/audio/a.wav", "data/boldidi.sqlite3", "data/boldidi.sqlite3-wal"];
    for (const name of [...names, ...data]) await plant(dir, "log", name, "x");
    const found = await capture(pack, dir);
    expect(found.map(({ place }) => place)).toEqual([
      "log",
      "outgoing",
      "response",
      "files",
      "database",
      "database",
    ]);
  });

  it("has nothing for an empty case", async () => {
    expect(await capture(pack, dir)).toEqual([]);
  });

  it("fails when a folder cannot be read", async () => {
    await plant(dir, "log", "log", "a file, not a folder");
    await expect(capture(pack, dir)).rejects.toThrow("ENOTDIR");
  });
});
