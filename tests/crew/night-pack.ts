import { readLog } from "../../src/core/log.ts";
import type { TargetPack } from "../../src/drive/target.ts";
import { nightPaths } from "../../src/crew/records.ts";
import { fakePack } from "../drive/fake-pack.ts";

/** The fake app with two cases a job, so a whole night takes seconds. */
export async function nightPack(): Promise<TargetPack> {
  const pack = await fakePack();
  return {
    ...pack,
    flows: ["signup", "visit_confirm"],
    failureFlows: ["visit_confirm"],
    failures: ["none", "llm_down"],
    shapes: ["english"],
    languages: ["en", "hi"],
  };
}

export const messages = (dir: string) =>
  readLog(nightPaths(dir).log).map(({ role, message }) => `[${role}] ${message}`);
