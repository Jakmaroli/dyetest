/** Saved results with hits, for tests of what happens after a pass. */
import type { CaseResult, Hit } from "../../src/core/types.ts";

export function hit(place: Hit["place"], where: string, field: Hit["field"] = "child"): Hit {
  return { field, place, where, form: "utf8", excerpt: "...Dye Child..." };
}

export function leakyResult(caseId: string, ...hits: Hit[]): CaseResult {
  return {
    caseId,
    jobId: caseId.split(".").slice(0, 3).join("."),
    startedAt: "2026-01-01T00:00:00.000Z",
    endedAt: "2026-01-01T00:00:01.000Z",
    status: hits.length > 0 ? "leak" : "clean",
    hits,
    httpStatus: [200],
  };
}
