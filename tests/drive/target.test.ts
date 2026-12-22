import { describe, expect, it } from "vitest";
import { loadTarget, parseCaseId, parseTarget } from "../../src/drive/target.ts";

const pack = await loadTarget("boldidi");

describe("the Bol Didi pack", () => {
  it("lists the flows, failures and rules", () => {
    expect(pack.flows).toHaveLength(9);
    expect(pack.failures).toHaveLength(8);
    expect(pack.languages).toHaveLength(7);
    expect(pack.policy.allowed).toContainEqual({ field: "child", place: "database" });
    expect(pack.policy.gone[0]?.flows).toContain("visit_confirm");
  });

  it("splits a case id", () => {
    expect(parseCaseId(pack, "boldidi.visit_confirm.llm_down.hindi.kn")).toEqual({
      flow: "visit_confirm",
      failure: "llm_down",
      language: "kn",
      jobId: "boldidi.visit_confirm.llm_down",
    });
  });

  it.each([
    "other.visit_confirm.none.english.en",
    "boldidi.nothing.none.english.en",
    "boldidi.visit_confirm.none.english.en.more",
    "boldidi.visit_confirm.none.english",
    "boldidi.visit_confirm.none.../.en",
    "boldidi.signup.llm_down.english.en",
  ])("refuses %s", (caseId) => {
    expect(() => parseCaseId(pack, caseId)).toThrow("Not a case");
  });

  it.each([
    ["[]", "must be a map"],
    ["env: {}\nname: 3", "name must be text"],
    ["env: {}\nname: a\ncodeDirEnv: B\ncommand: run", "command must be a list"],
  ])("refuses a damaged pack %j", (yaml, message) => {
    expect(() => parseTarget(yaml)).toThrow(message);
  });

  it("refuses a rule for an unknown place", () => {
    const yaml = `
name: a
codeDirEnv: B
command: []
ready: /
database: d
env: {}
flows: []
failureFlows: []
failures: []
shapes: []
languages: []
allowed: [{ field: child, place: disk }]
gone: []`;
    expect(() => parseTarget(yaml)).toThrow("place cannot be disk");
  });
});
