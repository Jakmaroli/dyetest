import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startStub, type Stub } from "../../src/drive/stub.ts";
import { stubScript, visitRecord } from "../../targets/boldidi/stub.ts";
import { DYE } from "../core/planted.ts";

let dir: string;
let stub: Stub;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dyetest-stub-"));
  stub = await startStub(stubScript(DYE), dir);
});

afterEach(async () => {
  await stub.close();
  await rm(dir, { recursive: true, force: true });
});

const chat = JSON.stringify({
  messages: [
    { role: "system", content: "extract" },
    { role: "user", content: DYE.child },
  ],
});
const post = (path: string, body = chat) => fetch(`${stub.url}${path}`, { method: "POST", body });

interface Chat {
  choices: { message: { content: string } }[];
}
const content = async (response: Response) =>
  ((await response.json()) as Chat).choices[0]?.message.content ?? "";

describe("the stub", () => {
  it("answers each service and saves what it received", async () => {
    expect(await (await post("/stt", "clip bytes")).text()).toContain("ka bachcha");
    expect(JSON.parse(await content(await post("/llm")))).toEqual(visitRecord(DYE));
    expect(await (await post("/tts")).text()).toContain("audios");
    expect((await post("/other")).status).toBe(404);
    expect((await readdir(dir)).sort()).toEqual(["llm-2", "stt-1", "tts-3", "unknown-4"]);
    expect(await readFile(join(dir, "stt-1"), "utf8")).toMatch(/^POST \/stt\n[^]*\n\nclip bytes$/);
    expect(stub.failed()).toBe(false);
  });

  it("fails only the service named by the mode", async () => {
    stub.setMode("llm_down");
    expect((await post("/stt")).status).toBe(200);
    expect(stub.failed()).toBe(false);
    expect((await post("/llm")).status).toBe(503);
    expect(stub.failed()).toBe(true);
  });

  it("repeats the user's input in an echo error", async () => {
    stub.setMode("llm_echo");
    const response = await post("/llm");
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { input: DYE.child } });
    stub.setMode("stt_echo");
    expect(await (await post("/stt", "raw")).text()).toContain('"raw"');
  });

  it("sends a cut-off answer for bad JSON", async () => {
    stub.setMode("llm_bad_json");
    const text = await content(await post("/llm"));
    expect(() => {
      JSON.parse(text);
    }).toThrow();
  });

  it("accepts a time-out request and never answers", async () => {
    stub.setMode("tts_timeout");
    const signal = AbortSignal.timeout(500);
    await expect(fetch(`${stub.url}/tts`, { method: "POST", signal })).rejects.toThrow("timeout");
    expect(stub.failed()).toBe(true);
    expect(await readdir(dir)).toEqual(["tts-1"]);
  });

  it("refuses a mode it does not know", () => {
    expect(() => stub.setMode("sms_down")).toThrow("Unknown stub mode");
    expect(() => stub.setMode("llm")).toThrow("Unknown stub mode");
  });
});
