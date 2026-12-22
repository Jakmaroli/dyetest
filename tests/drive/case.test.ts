import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../../scripts/one-case.ts";
import { makeDye } from "../../src/core/dye.ts";
import { runCase } from "../../src/drive/case.ts";
import { fakePack } from "./fake-pack.ts";

const pack = await fakePack();
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dyetest-run-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const run = (caseId: string) => runCase(pack, caseId, { codeDir: dir, workDir: dir });

// The fake app is not Bol Didi. These check that each flow runs and is searched.
describe("runCase with the fake app", () => {
  it.each(pack.flows)("runs %s to the end", async (flow) => {
    const result = await run(`boldidi.${flow}.none.english.en`);
    expect(result.error).toBeUndefined();
    expect(result.httpStatus.length).toBeGreaterThan(0);
  });

  it.each(pack.failureFlows)("reaches the failure in %s", async (flow) => {
    const result = await run(`boldidi.${flow}.llm_down.english.en`);
    expect(result.error).toBeUndefined();
    expect(result.httpStatus).toContain(502);
  });

  it.each(pack.failures.filter((failure) => failure !== "none"))(
    "reaches %s",
    async (failure) => {
      const result = await run(`boldidi.visit_confirm.${failure}.english.en`);
      expect(result.error).toBeUndefined();
    },
  );

  it("reports the clip left behind when a visit cannot be confirmed", async () => {
    const id = "boldidi.visit_confirm.llm_down.english.en";
    const result = await run(id);
    expect(result).toMatchObject({ status: "leak", jobId: "boldidi.visit_confirm.llm_down" });
    expect(result.hits).toContainEqual(
      expect.objectContaining({ field: "clip", place: "files", where: "data/audio/v1.wav" }),
    );
    expect(await readdir(join(dir, id))).toEqual(["data", "log", "outgoing", "response"]);
    const signup = await readFile(join(dir, id, "response", "1-signup"), "utf8");
    expect(signup).toContain("set-cookie");
  });

  it.each(pack.failures.filter((failure) => !["none", "tts_timeout"].includes(failure)))(
    "reports the clip when %s leaves no draft",
    async (failure) => {
      const result = await run(`boldidi.visit_draft.${failure}.english.en`);
      // The fake app keeps the clip. Bol Didi deletes it after bad JSON.
      expect(result.hits).toContainEqual(
        expect.objectContaining({ field: "clip", place: "files" }),
      );
    },
  );

  it.each([
    "visit_draft.none",
    "visit_draft.tts_timeout",
    "visit_field.llm_down",
    "visit_field.stt_timeout",
  ])("allows the clip of a saved draft in %s", async (job) => {
    const result = await run(`boldidi.${job}.english.en`);
    expect(result).toMatchObject({ status: "clean", hits: [] });
    expect(result.draftClip).toMatch(/^data\/audio\/.+\.wav$/);
  });

  it("is clean when nothing is where it should not be", async () => {
    const result = await run("boldidi.visit_confirm.none.english.en");
    expect(result).toMatchObject({ status: "clean", hits: [], httpStatus: [200, 200, 200] });
    expect(result.draftClip).toBeUndefined();
  });

  it("never lets the app write in the target's folder, given a relative work folder", async () => {
    const id = "boldidi.signup.none.english.en";
    const workDir = relative(process.cwd(), join(dir, "work"));
    const result = await runCase(pack, id, { codeDir: dir, workDir });
    expect(result.error).toBeUndefined();
    expect(await readdir(dir)).toEqual(["work"]);
  });

  it("starts from an empty folder each time", async () => {
    const id = "boldidi.visit_draft.none.english.en";
    await run(id);
    await run(id);
    expect(await readdir(join(dir, id, "outgoing"))).toHaveLength(3);
  });

  it("is an error when the app does not start", async () => {
    const broken = { ...pack, command: ["no-such-program"] };
    const id = "boldidi.signup.none.english.en";
    const result = await runCase(broken, id, { codeDir: dir, workDir: dir });
    expect(result.status).toBe("error");
    expect(result.error).toContain("stopped before it was ready");
  });

  it("refuses a flow the pack names but the code does not have", async () => {
    const odd = { ...pack, flows: ["dance"] };
    const id = "boldidi.dance.none.english.en";
    await expect(runCase(odd, id, { codeDir: dir, workDir: dir })).rejects.toThrow("no flow");
  });

  it("does not put a value of the dye in an error", async () => {
    const id = "boldidi.visit_confirm.none.english.en";
    const noStub = { ...pack, env: { ...pack.env, STT_URL: "{stub}/nowhere" } };
    const result = await runCase(noStub, id, { codeDir: dir, workDir: dir });
    expect(result.error).toBe("visit answered 502 with no record");
    expect(result.error).not.toContain(makeDye(id).child);
  });
});

describe("one-case", () => {
  const call = async (args: string[], env: NodeJS.ProcessEnv) => {
    const results: string[] = [];
    const notes: string[] = [];
    const output = {
      result: (line: string) => results.push(line),
      note: (line: string) => notes.push(line),
    };
    const code = await main(args, env, output, () => Promise.resolve(pack), dir);
    return { code, results, notes };
  };

  it("prints the result of one case", async () => {
    const id = "boldidi.signup.none.english.en";
    const { code, results, notes } = await call([id], { BOLDIDI_DIR: dir });
    expect(code).toBe(0);
    expect(JSON.parse(results[0] ?? "")).toMatchObject({ caseId: id });
    expect(notes).toEqual([`Case folder: ${join(dir, id)}`]);
  });

  it("says what is missing", async () => {
    expect(await call([], {})).toMatchObject({ code: 1, notes: [expect.stringContaining("Usage")] });
    const noDir = await call(["boldidi.signup.none.english.en"], {});
    expect(noDir).toMatchObject({ code: 1, notes: ["Set BOLDIDI_DIR in .env"] });
  });
});
