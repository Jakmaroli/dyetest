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

/** One captured file and the place it was captured from. */
export interface Source {
  place: Place;
  path: string;
}

/** Where a field is expected. `where`, when given, is the start of the path. */
export interface Rule {
  field: Hit["field"];
  place: Place;
  where?: string;
}

/** A value that must be gone once one of these flows has ended. */
export interface GoneRule extends Rule {
  flows: string[];
  /** When given, only after one of these failures, and only if no draft was saved. */
  failures?: string[];
}

/** How a case went, as far as the rules care. */
export interface Outcome {
  flow: string;
  failure: string;
  /** Whether the app answered that it saved a draft. */
  saved: boolean;
}

/** The rules of one target. */
export interface Policy {
  allowed: Rule[];
  gone: GoneRule[];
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
  /** The recording a draft nobody confirmed still keeps. Allowed, so not a hit. */
  draftClip?: string;
}

/** What the Detective sees of one leak: the same failure, place and file again. */
export interface Sign {
  failure: string;
  place: Place;
  where: string;
}

export interface Leak {
  id: string;
  /** A few words from Triage. A label, never evidence. */
  title: string;
  signs: Sign[];
  target: string;
  place: Place;
  failure: string;
  flows: string[];
  caseIds: string[];
  example: Hit;
  state: "found" | "fixing" | "proven" | "needs-human";
  reason?: string;
  /** Set while it waits for a usage limit to pass: what Tirion said. */
  waiting?: string;
  /** The draft pull request with the fix. */
  pr?: string;
}
