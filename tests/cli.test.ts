import { describe, expect, it } from "vitest";
import { run } from "../src/cli.ts";

describe("run", () => {
  it.each(["night", "plug-test", "report", "verify-log"])("says %s is not built", (command) => {
    const lines: string[] = [];
    expect(run([command], (line) => lines.push(line))).toBe(1);
    expect(lines).toEqual([`${command}: not built yet`]);
  });

  it("handles a missing command", () => {
    const lines: string[] = [];
    expect(run([], (line) => lines.push(line))).toBe(1);
    expect(lines).toEqual(["(no command): not built yet"]);
  });
});
