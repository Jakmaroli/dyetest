import { appendFileSync, existsSync, mkdirSync, readFileSync, truncateSync } from "node:fs";
import { dirname } from "node:path";

const NEWLINE = 0x0a;

/** Cuts off a last line that a killed process did not finish writing. */
function dropHalfLine(path: string): void {
  if (!existsSync(path)) return;
  const bytes = readFileSync(path);
  const end = bytes.lastIndexOf(NEWLINE) + 1;
  if (end < bytes.length) truncateSync(path, end);
}

/**
 * Appends one line. Synchronous, so two jobs in the same process cannot
 * interleave. A file has one writing process at a time.
 */
export function appendLine(path: string, line: string): void {
  mkdirSync(dirname(path), { recursive: true });
  dropHalfLine(path);
  appendFileSync(path, `${line}\n`);
}

/** Reads every finished line. A missing file has none. */
export function readLines(path: string): string[] {
  if (!existsSync(path)) return [];
  // The last element is either empty or a half-written line.
  return readFileSync(path, "utf8").split("\n").slice(0, -1);
}

/** Appends one record as one JSON line. */
export function appendRecord(path: string, record: object): void {
  appendLine(path, JSON.stringify(record));
}

export function readRecords(path: string): unknown[] {
  return readLines(path).map((line): unknown => JSON.parse(line));
}
