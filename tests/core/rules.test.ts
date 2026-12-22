import { describe, expect, it } from "vitest";
import { findLeaks } from "../../src/core/detect.ts";
import type { Hit, Policy } from "../../src/core/types.ts";

function hit(field: Hit["field"], place: Hit["place"], where: string): Hit {
  return { field, place, where, form: "plain", excerpt: "" };
}

const after = (flow: string, failure = "none", saved = true) => ({ flow, failure, saved });

const policy: Policy = {
  allowed: [
    { field: "child", place: "database" },
    { field: "child", place: "outgoing", where: "stub/stt" },
    { field: "clip", place: "files" },
  ],
  gone: [
    { field: "clip", place: "files", flows: ["visit_confirm"] },
    { field: "clip", place: "files", flows: ["visit_draft"], failures: ["llm_down"] },
  ],
};

describe("findLeaks", () => {
  it("drops hits the allowed list permits", () => {
    const hits = [hit("child", "database", "db"), hit("child", "outgoing", "stub/stt-1")];
    expect(findLeaks(hits, policy, after("visit_draft"))).toEqual([]);
  });

  it("keeps a hit for another field, place or path", () => {
    const hits = [
      hit("mother", "database", "db"),
      hit("child", "log", "app.log"),
      hit("child", "outgoing", "stub/llm-1"),
    ];
    expect(findLeaks(hits, policy, after("visit_draft"))).toEqual(hits);
  });

  it("requires the clip to be gone after the named flow only", () => {
    const hits = [hit("clip", "files", "data/clips/a.wav")];
    expect(findLeaks(hits, policy, after("visit_draft"))).toEqual([]);
    expect(findLeaks(hits, policy, after("visit_confirm"))).toEqual(hits);
  });

  it("requires the clip to be gone when a named failure left no draft", () => {
    const hits = [hit("clip", "files", "data/clips/a.wav")];
    expect(findLeaks(hits, policy, after("visit_draft", "llm_down", false))).toEqual(hits);
    expect(findLeaks(hits, policy, after("visit_draft", "llm_down", true))).toEqual([]);
    expect(findLeaks(hits, policy, after("visit_draft", "tts_timeout", false))).toEqual([]);
    expect(findLeaks(hits, policy, after("visit_field", "llm_down", false))).toEqual([]);
  });
});
