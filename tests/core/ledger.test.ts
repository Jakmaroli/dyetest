import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendRecord, readRecords } from "../../src/core/ledger.ts";

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "dyetest-ledger-"));
  path = join(dir, "night", "cases.jsonl");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("ledger", () => {
  it("reads a missing file as empty", () => {
    expect(readRecords(path)).toEqual([]);
  });

  it("appends and reads back in order", () => {
    appendRecord(path, { caseId: "a", error: "two\nlines" });
    appendRecord(path, { caseId: "b" });
    expect(readRecords(path)).toEqual([{ caseId: "a", error: "two\nlines" }, { caseId: "b" }]);
  });

  it("ignores a half-written last line", () => {
    appendRecord(path, { caseId: "a" });
    writeFileSync(path, '{"caseId":"b', { flag: "a" });
    expect(readRecords(path)).toEqual([{ caseId: "a" }]);
  });

  it("appends cleanly after a half-written line", () => {
    appendRecord(path, { caseId: "a" });
    writeFileSync(path, '{"caseId":"बच्', { flag: "a" });
    appendRecord(path, { caseId: "c" });
    expect(readFileSync(path, "utf8")).toBe('{"caseId":"a"}\n{"caseId":"c"}\n');
  });

  it("recovers when the only line is half-written", () => {
    appendRecord(path, { caseId: "a" });
    writeFileSync(path, '{"ca');
    appendRecord(path, { caseId: "b" });
    expect(readRecords(path)).toEqual([{ caseId: "b" }]);
  });

  it("fails loudly on a damaged finished line", () => {
    appendRecord(path, { caseId: "a" });
    writeFileSync(path, "garbage\n", { flag: "a" });
    expect(() => readRecords(path)).toThrow(SyntaxError);
  });
});
