/** Somewhere data can end up. */
export type Place = "log" | "files" | "database" | "response" | "outgoing";

/** The fake values for one case. */
export interface Dye {
  caseId: string;
  child: string;
  mother: string;
  phone: string;
  pin: string;
  clip: Uint8Array;
}

/** One place where a dye value was found. */
export interface Hit {
  field: "child" | "mother" | "phone" | "pin" | "clip";
  place: Place;
  /** Path relative to the case folder, with random ids replaced by `<id>`. */
  where: string;
  form: string;
  /** At most 120 characters around the match. */
  excerpt: string;
}

export interface CaseResult {
  caseId: string;
  jobId: string;
  startedAt: string;
  endedAt: string;
  status: "clean" | "leak" | "error";
  hits: Hit[];
  httpStatus: number[];
  error?: string;
}

export interface Leak {
  id: string;
  target: string;
  place: Place;
  failure: string;
  flows: string[];
  caseIds: string[];
  example: Hit;
  state: "found" | "fixing" | "proven" | "needs-human";
  reason?: string;
}
