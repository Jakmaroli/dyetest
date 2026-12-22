/** Steps 5 of the fix loop: a draft pull request, then SonarQube's word on that commit. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "../core/files.ts";
import type { Leak } from "../core/types.ts";
import type { TargetPack } from "../drive/target.ts";
import { branchOf, fixLog, type FixContext, type Judged } from "./attempt.ts";
import { publish } from "./github.ts";
import { sonarGate } from "./sonar.ts";
import { patch } from "./worktree.ts";

export const publishes = (pack: TargetPack) => Boolean(pack.remote && pack.sonarProjectKey);

/** Says what was found and checked. No excerpt: the target's repository may be public. */
function body(leak: Leak, local: Judged): string {
  return [
    `DyeTest sent made-up customer data through this app and a byte search found it: ${leak.title}.`,
    "",
    `- Flows: ${leak.flows.join(", ")}`,
    `- Failure: ${leak.failure}`,
    `- Cases that leaked: ${leak.caseIds.length}`,
    `- Local gate passed, ${local.casesRun} cases run again and the app's tests`,
    "",
    "Opened as a draft. DyeTest never merges.",
  ].join("\n");
}

/**
 * Publishes the branch the local gate passed and waits for SonarQube. Safe to run again:
 * what exists already is not made twice.
 */
export async function accept(
  context: FixContext,
  leak: Leak,
  folder: string,
  local: Judged,
): Promise<Judged> {
  const { pack, repo, base, env, sonar } = context;
  const { remote, sonarProjectKey } = pack;
  if (!remote || !sonarProjectKey) {
    fixLog(context, leak, "not published: target.yaml names no remote and Sonar project");
    return local;
  }
  await writeFileAtomic(join(folder, "local.json"), JSON.stringify(local, null, 2));
  try {
    const branch = branchOf(leak);
    const gated = await readFile(join(folder, "diff.patch"), "utf8");
    if (patch(repo, base, `refs/heads/${branch}`) !== gated) {
      throw new Error(`${branch} is not what the local gate passed`);
    }
    const title = `Fix data leak: ${leak.title}`;
    const request = { tree: repo, remote, branch, title, body: body(leak, local), env };
    const { commit, pr } = publish(request);
    fixLog(context, leak, `pushed commit=${commit} pr=${pr.url}`);
    const result = await sonarGate({
      ...sonar,
      projectKey: sonarProjectKey,
      pullRequest: pr.number,
      commit,
      token: env["SONAR_TOKEN"],
    });
    const { pass, reasons, missing } = result;
    const stop = missing ? { stop: "publish" as const } : {};
    return { ...local, pass, reasons, commit, pr: pr.url, ...stop };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    const reasons = [`The fix could not be published: ${why.slice(0, 500)}`];
    return { ...local, pass: false, reasons, stop: "publish" };
  }
}
