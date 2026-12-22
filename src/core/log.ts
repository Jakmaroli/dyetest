import { appendLine, readLines } from "./ledger.ts";

/** One event in night-shift.log: `<UTC time> pid=<n> [role] message`. */
export interface LogEntry {
  time: string;
  pid: number;
  role: string;
  message: string;
}

const LINE = /^(\S+) pid=(\d+) \[([^\]]+)\] (.*)$/;

/** Writes one event as one line. Line breaks in the message become spaces. */
export function logEvent(path: string, role: string, message: string, now = new Date()): void {
  const flat = message.replace(/[\r\n]+/g, " ");
  appendLine(path, `${now.toISOString()} pid=${process.pid} [${role}] ${flat}`);
}

function parseLine(line: string): LogEntry {
  const match = LINE.exec(line);
  if (!match) throw new Error(`Damaged log line: ${line}`);
  const [, time = "", pid = "", role = "", message = ""] = match;
  return { time, pid: Number(pid), role, message };
}

/** Reads every finished event. A half-written last line is ignored. */
export function readLog(path: string): LogEntry[] {
  return readLines(path).map(parseLine);
}
