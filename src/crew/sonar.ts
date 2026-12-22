/**
 * SonarQube Cloud's quality gate for one pull request. A result counts only when the
 * analysis is of the exact commit pushed: an old pass is not a pass.
 */
import { setTimeout as sleep } from "node:timers/promises";

const SONAR_URL = "https://sonarcloud.io";
const WAIT_MS = 15 * 60_000;
const POLL_MS = 15_000;
const CALL_MS = 30_000;
const MAX_ISSUES = 20;

export interface SonarOptions {
  url?: string;
  /** How long to wait for the analysis. */
  waitMs?: number;
  pollMs?: number;
}

export interface SonarQuery extends SonarOptions {
  projectKey: string;
  pullRequest: number;
  commit: string;
  /** Without one only public projects can be read. */
  token?: string | undefined;
}

export interface SonarResult {
  pass: boolean;
  /** No result arrived. Changing the code again would not help. */
  missing?: boolean;
  reasons: string[];
}

interface Analyses {
  pullRequests?: { key: string; commit?: { sha?: string } }[];
}

interface Gate {
  projectStatus?: {
    status: string;
    conditions?: {
      status: string;
      metricKey: string;
      actualValue?: string;
      errorThreshold?: string;
    }[];
  };
}

interface Issues {
  issues?: { rule: string; message: string; component: string; line?: number }[];
}

async function get(query: SonarQuery, path: string, params: Record<string, string>) {
  const url = new URL(`/api/${path}`, query.url ?? SONAR_URL);
  url.search = new URLSearchParams(params).toString();
  const headers: Record<string, string> = query.token
    ? { authorization: `Bearer ${query.token}` }
    : {};
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(CALL_MS) });
  if (!response.ok) throw new Error(`SonarQube answered ${response.status} to ${path}`);
  return (await response.json()) as unknown;
}

/** The commit SonarQube last analysed for the pull request. */
async function analysed(query: SonarQuery): Promise<string | undefined> {
  const project = { project: query.projectKey };
  const list = (await get(query, "project_pull_requests/list", project)) as Analyses;
  const ours = list.pullRequests?.find(({ key }) => key === String(query.pullRequest));
  return ours?.commit?.sha;
}

async function newIssues(query: SonarQuery): Promise<string[]> {
  const params = {
    componentKeys: query.projectKey,
    pullRequest: String(query.pullRequest),
    resolved: "false",
    ps: String(MAX_ISSUES),
  };
  const { issues = [] } = (await get(query, "issues/search", params)) as Issues;
  return issues.map(({ rule, message, component, line }) => {
    const file = component.slice(component.indexOf(":") + 1);
    const where = line === undefined ? file : `${file}:${line}`;
    return `SonarQube new issue in ${where}: ${message} (${rule})`;
  });
}

/** The verdict on the pushed commit, or nothing while there is none yet. */
async function verdict(query: SonarQuery): Promise<SonarResult | undefined> {
  if ((await analysed(query)) !== query.commit) return undefined;
  const params = { projectKey: query.projectKey, pullRequest: String(query.pullRequest) };
  const { projectStatus } = (await get(query, "qualitygates/project_status", params)) as Gate;
  // A newer analysis could have replaced ours between the two questions.
  if ((await analysed(query)) !== query.commit) return undefined;
  if (projectStatus?.status === "OK") return { pass: true, reasons: [] };
  if (projectStatus?.status !== "ERROR") return undefined;
  const failed = (projectStatus.conditions ?? [])
    .filter(({ status }) => status === "ERROR")
    .map(
      ({ metricKey, actualValue = "?", errorThreshold = "?" }) =>
        `SonarQube quality gate failed: ${metricKey} is ${actualValue}, limit ${errorThreshold}`,
    );
  const reasons = [...failed, ...(await newIssues(query))];
  return { pass: false, reasons: reasons.length ? reasons : ["SonarQube quality gate failed"] };
}

/** Waits for the analysis of `commit`. A failed call is tried again until time is up. */
export async function sonarGate(query: SonarQuery): Promise<SonarResult> {
  const { waitMs = WAIT_MS, pollMs = POLL_MS, commit } = query;
  const deadline = Date.now() + waitMs;
  let problem = "";
  for (;;) {
    try {
      const found = await verdict(query);
      if (found) return found;
      problem = "";
    } catch (error) {
      problem = `. Last error: ${error instanceof Error ? error.message : String(error)}`;
    }
    if (Date.now() >= deadline) break;
    await sleep(pollMs);
  }
  const waited = `${Math.round(waitMs / 60_000)} minutes`;
  const why = `SonarQube gave no result for commit ${commit} within ${waited}${problem}`;
  return { pass: false, missing: true, reasons: [why] };
}
