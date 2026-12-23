import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelProvider, ModelRequest } from "@future-agi/omega-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendRecord } from "../../src/core/ledger.ts";
import { readLog } from "../../src/core/log.ts";
import { nightPaths } from "../../src/crew/records.ts";
import { readLeaks, triage } from "../../src/crew/triage.ts";
import { hit, leakyResult } from "./leaky.ts";

let dir: string;
beforeEach(async () => {
  waits = [];
  dir = await mkdtemp(join(tmpdir(), "dyetest-triage-"));
  const save = (id: string, ...hits: Parameters<typeof leakyResult>[1][]) =>
    appendRecord(nightPaths(dir).cases, leakyResult(id, ...hits));
  save("app.visit.llm_down.english.en", hit("log", "log/stdout.log"));
  save("app.visit.llm_echo.english.en", hit("log", "log/stdout.log"));
  save("app.visit.llm_down.english.hi", hit("files", "data/audio/<id>.wav", "clip"));
  // A later pass is not triaged again.
  save("app.visit.stt_down.english.en~2", hit("log", "log/stderr.log"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Replies in turn; the last reply repeats. */
function model(first: unknown, seen: string[] = [], ...later: unknown[]): () => ModelProvider {
  const replies = [first, ...later];
  return () => ({
    id: "fake",
    supports: ["text"],
    generate(request: ModelRequest) {
      seen.push(JSON.stringify(request.messages));
      const reply = replies.length > 1 ? replies.shift() : replies[0];
      if (reply instanceof Error) return Promise.reject(reply);
      return Promise.resolve({ content: JSON.stringify(reply) });
    },
  });
}

/** The waits asked for. Nothing really waits. */
let waits: number[] = [];
const wait = (ms: number) => {
  waits.push(ms);
  return Promise.resolve();
};
const run = (provider: () => ModelProvider, env = {}) =>
  triage({ name: "one", dir, env, provider, wait });
const said = () => readLog(nightPaths(dir).log).map(({ message }) => message);

describe("triage", () => {
  it("merges the groups the model says share a cause, and saves them", async () => {
    const seen: string[] = [];
    const reply = {
      leaks: [
        { groups: ["g1", "g2"], title: "Child name\nin the log" },
        { groups: ["g3"], title: "" },
      ],
    };
    const leaks = await run(model(reply, seen));
    expect(leaks.map(({ title }) => title)).toEqual([
      "Child name in the log",
      "clip in data/audio/<id>.wav",
    ]);
    expect(leaks[0]).toMatchObject({ failure: "llm_down, llm_echo", state: "found" });
    expect(leaks[0]?.caseIds).toHaveLength(2);
    expect(leaks[0]?.id).toMatch(/^log-llm_down-[0-9a-f]{6}$/);
    expect(seen[0]).toContain("visit");
    expect(await readLeaks(dir)).toEqual(leaks);
    expect(await run(model(new Error("not asked again")))).toEqual(leaks);
  });

  it.each([
    ["the call fails", new Error("quota used up"), "quota used up"],
    ["a group is left out", { leaks: [{ groups: ["g1"], title: "a" }] }, "left out g2, g3"],
    ["a group is made up", { leaks: [{ groups: ["g9"], title: "a" }] }, "unknown"],
    ["places are mixed", { leaks: [{ groups: ["g1", "g2", "g3"], title: "a" }] }, "mixed"],
    ["the shape is wrong", { nothing: true }, "plain grouping"],
  ])("uses the plain grouping and logs it when %s", async (_name, reply, message) => {
    const leaks = await run(model(reply));
    expect(leaks).toHaveLength(2);
    expect(said().join()).toContain(message);
  });

  it("uses the model's answer when it fails twice and then works", async () => {
    const seen: string[] = [];
    const down = new Error("stream cut off");
    const good = { leaks: ["g1", "g2", "g3"].map((id) => ({ groups: [id], title: id })) };
    const leaks = await run(model(down, seen, down, good));
    expect(leaks.map(({ title }) => title)).toEqual(["g1", "g2", "g3"]);
    expect(seen).toHaveLength(3);
    expect(waits).toEqual([20_000, 20_000]);
    expect(said().filter((line) => line.includes("stream cut off"))).toEqual([
      "try 1 of 3 failed: stream cut off",
      "try 2 of 3 failed: stream cut off",
    ]);
  });

  it("joins groups that differ only in the failure when every try fails", async () => {
    const seen: string[] = [];
    const leaks = await run(model(new Error("down"), seen));
    expect(seen).toHaveLength(3);
    expect(waits).toEqual([20_000, 20_000]);
    expect(said().filter((line) => line.startsWith("try "))).toHaveLength(3);
    expect(said().at(-1)).toMatch(/^model unavailable.*3 plain groups into 2 leaks$/);
    expect(leaks.map(({ failure }) => failure)).toEqual(["llm_down, llm_echo", "llm_down"]);
    expect(leaks[0]?.signs).toHaveLength(2);
    expect(leaks[0]?.caseIds).toHaveLength(2);
  });

  it("keeps different targets, places, files and fields apart in the fallback", async () => {
    await rm(nightPaths(dir).cases);
    const save = (id: string, ...found: Parameters<typeof leakyResult>[1][]) =>
      appendRecord(nightPaths(dir).cases, leakyResult(id, ...found));
    save("app.visit.llm_down.english.en", hit("log", "a.log"));
    save("other.visit.llm_down.english.en", hit("log", "a.log"));
    save("app.visit.llm_echo.english.en", hit("files", "a.log"));
    save("app.visit.stt_down.english.en", hit("log", "b.log"));
    save("app.visit.tts_down.english.en", hit("log", "a.log", "phone"));
    expect(await run(model(new Error("down")))).toHaveLength(5);
  });

  it("uses the plain grouping when no model is set", async () => {
    expect(await triage({ name: "one", dir, env: {}, wait })).toHaveLength(2);
    expect(said().join()).toContain("TRIAGE_MODEL is not set");
    expect(waits).toEqual([]);
  });

  it("asks no model when nothing was found", async () => {
    await rm(nightPaths(dir).cases);
    expect(await run(model(new Error("not asked")))).toEqual([]);
  });
});
