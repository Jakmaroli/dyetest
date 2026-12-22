import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "../src/cli.ts";
import { ROOT } from "../src/drive/target.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dyetest-cli-"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

async function call(args: string[]) {
  const lines: string[] = [];
  const code = await run(args, (line) => lines.push(line));
  return { code, lines };
}

describe("run", () => {
  it("writes a night's report, or says there is no night", async () => {
    const where = ["--name", "a", "--runs-dir", dir];
    expect((await call(["report", ...where])).lines[0]).toContain("No night in");
    await mkdir(join(dir, "a"));
    await writeFile(join(dir, "a", "night-shift.log"), "");
    expect(await call(["report", ...where])).toEqual({
      code: 0,
      lines: [
        `Report: ${join(dir, "a", "report.html")}`,
        `Markdown: ${join(dir, "a", "report.md")}`,
      ],
    });
  });

  it("handles a missing or unknown command", async () => {
    expect((await call([])).lines).toEqual(["(no command): not built yet"]);
    expect((await call(["toString"])).lines).toEqual(["toString: not built yet"]);
  });

  it.each([
    [["night"], "--name"],
    [["night", "--name", "a", "--hours", "soon"], "--hours"],
    [["night", "--name", "a", "--speed", "2"], "--speed"],
  ])("explains what is wrong with %j", async (args, message) => {
    const { code, lines } = await call(args);
    expect(code).toBe(1);
    expect(lines[0]).toContain(message);
  });

  it("fails the plug test when its night cannot run", async () => {
    vi.stubEnv("BOLDIDI_DIR", join(dir, "nowhere"));
    const { code, lines } = await call(["plug-test", "--runs-dir", dir]);
    expect(code).toBe(1);
    expect(lines).toEqual(["The night saved 0 cases and stopped before 5"]);
    await mkdir(join(dir, "taken"));
    expect((await call(["plug-test", "--runs-dir", dir, "--name", "taken"])).lines[0]).toContain(
      "already exists",
    );
  }, 30_000);

  it.each(["night", "plug-test", "verify-log", "fix-one", "report"])(
    "%s refuses names and folders that lead elsewhere",
    async (command) => {
      // Far enough up to leave DyeTest and the temporary folder, wherever they are.
      const up = "../".repeat(20);
      const bad = [
        ...["../up", "/etc", "a/b", "..", ".hidden", ""].map((name) => ["--name", name]),
        ["--name", "a", "--targets", "boldidi,../up"],
        ["--name", "a", "--leak", "../up"],
        ...["--runs-dir", "--work-dir"].flatMap((flag) =>
          ["/etc", `${dir}/../../etc`, `${up}etc`, `${ROOT}${up}etc`, tmpdir()].map((path) => [
            ...["--name", "a", flag, path],
          ]),
        ),
      ];
      for (const args of bad) {
        const { code, lines } = await call([command, ...args]);
        expect(code, args.join(" ")).toBe(1);
        expect(lines[0], args.join(" ")).toMatch(/^Not (a \w+ name|inside )/);
      }
    },
  );

  it("explains what fix-one needs", async () => {
    expect((await call(["fix-one", "--name", "a"])).lines).toEqual([
      "Say which leak with --leak",
    ]);
    const none = await call(["fix-one", "--name", "a", "--leak", "x", "--runs-dir", dir]);
    expect(none.code).toBe(1);
    expect(none.lines[0]).toContain("No night has saved cases");
  });

  it("runs a night and then verifies its log", async () => {
    vi.stubEnv("BOLDIDI_DIR", dir);
    const where = ["--name", "a", "--runs-dir", dir, "--work-dir", dir];
    const night = await call(["night", ...where, "--only", "nothing"]);
    expect(night).toEqual({ code: 1, lines: ["No job called nothing"] });

    const short = await call(["verify-log", ...where]);
    expect(short.code).toBe(1);
    expect(short.lines.at(-1)).toBe("a: the log FAILED");
    const passed = await call(["verify-log", ...where, "--hours", "0"]);
    expect(passed).toEqual({ code: 0, lines: ["a: the log passed"] });
  });
});
