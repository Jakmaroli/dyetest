/** What the fake tirion does in the usage limit tests. */
import type { Step } from "./fake-target.ts";

export const LIMIT: Step = {
  exit: 1,
  result: { exit_classification: "provider_error", error: "usage limit" },
};

/** Fixes the log leak and the clip leak. */
export const FIX_BOTH: Step[] = [
  { when: "log/stdout.log", write: { "leaks.txt": "files\n" } },
  { when: "data/audio", write: { "leaks.txt": "log\n" } },
];
