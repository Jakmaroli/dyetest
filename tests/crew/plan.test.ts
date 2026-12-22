import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { makeDye } from "../../src/core/dye.ts";
import { buildPlan, loadOrMakePlan, passId } from "../../src/crew/plan.ts";
import { loadTarget, parseCaseId } from "../../src/drive/target.ts";

const pack = await loadTarget("boldidi");

describe("buildPlan", () => {
  const plan = buildPlan([pack]);
  const count = (slow: boolean) =>
    plan.jobs.filter((job) => job.slow === slow).flatMap((job) => job.cases).length;

  it("has the jobs and cases of SPEC.md", () => {
    expect(plan.jobs).toHaveLength(44);
    expect(count(false)).toBe(812);
    expect(count(true)).toBe(105);
  });

  it("puts time-out jobs last, with plain English names only", () => {
    const first = plan.jobs.findIndex((job) => job.slow);
    expect(plan.jobs.slice(first).every((job) => job.slow)).toBe(true);
    for (const id of plan.jobs.slice(first).flatMap((job) => job.cases)) {
      expect(id).toContain("_timeout.english.");
    }
  });

  it("lists only cases the pack accepts, in every pass", () => {
    for (const job of plan.jobs) {
      for (const id of job.cases) {
        expect(parseCaseId(pack, passId(id, 12)).jobId).toBe(job.id);
      }
    }
  });

  it("can be narrowed to one job", () => {
    const one = buildPlan([pack], "boldidi.signup.none");
    expect(one).toMatchObject({ only: "boldidi.signup.none", targets: ["boldidi"] });
    expect(one.jobs.map((job) => job.id)).toEqual(["boldidi.signup.none"]);
    expect(() => buildPlan([pack], "boldidi.signup.llm_down")).toThrow("No job called");
    expect(() => buildPlan([])).toThrow("No jobs");
  });
});

describe("passes", () => {
  const id = "boldidi.visit_confirm.none.english.en";

  it("give the same case different dye", () => {
    expect(passId(id, 1)).toBe(id);
    expect(passId(id, 2)).toBe(`${id}~2`);
    expect(makeDye(passId(id, 2)).child).not.toBe(makeDye(id).child);
  });

  it.each(["~1", "~0", "~x", "~2~3"])("do not allow the suffix %s", (suffix) => {
    expect(() => parseCaseId(pack, `${id}${suffix}`)).toThrow("Not a case");
  });
});

describe("loadOrMakePlan", () => {
  it("keeps the first plan it saved", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dyetest-plan-"));
    const path = join(dir, "plan.json");
    const made = buildPlan([pack], "boldidi.signup.none");
    expect(await loadOrMakePlan(path, () => Promise.resolve(made))).toEqual(made);
    expect(await loadOrMakePlan(path, () => Promise.reject(new Error("again")))).toEqual(made);
    await rm(dir, { recursive: true, force: true });
  });
});
