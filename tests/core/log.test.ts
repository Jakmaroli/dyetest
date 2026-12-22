import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { logEvent, readLog } from "../../src/core/log.ts";

let dir: string;
let path: string;
const now = new Date("2000-01-02T03:04:05.000Z");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dyetest-log-"));
  path = join(dir, "night-shift.log");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("log", () => {
  it("reads a missing log as empty", () => {
    expect(readLog(path)).toEqual([]);
  });

  it("writes one line per event and reads it back", () => {
    logEvent(path, "night", "alive", now);
    logEvent(path, "driver", "first\r\nsecond", now);
    const time = now.toISOString();
    expect(readLog(path)).toEqual([
      { time, pid: process.pid, role: "night", message: "alive" },
      { time, pid: process.pid, role: "driver", message: "first second" },
    ]);
  });

  it("uses the current time by default", () => {
    const before = Date.now();
    logEvent(path, "night", "alive");
    const written = Date.parse(readLog(path)[0]?.time ?? "");
    expect(written).toBeGreaterThanOrEqual(before);
    expect(written).toBeLessThanOrEqual(Date.now());
  });

  it("ignores a half-written last line, then appends cleanly", () => {
    logEvent(path, "night", "one", now);
    writeFileSync(path, "2000-01-02T03:04", { flag: "a" });
    expect(readLog(path)).toHaveLength(1);
    logEvent(path, "night", "two", now);
    expect(readLog(path).map((entry) => entry.message)).toEqual(["one", "two"]);
  });

  it("fails loudly on a damaged finished line", () => {
    writeFileSync(path, "garbage\n");
    expect(() => readLog(path)).toThrow("Damaged log line");
  });
});
