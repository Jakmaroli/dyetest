/** The plain grouping: leaks with the same target, failure, place and file. No model. */
import { createHash } from "node:crypto";
import type { CaseResult, Hit, Leak, Sign } from "../core/types.ts";

export interface Group extends Sign {
  id: string;
  target: string;
  fields: string[];
  forms: string[];
  flows: string[];
  caseIds: string[];
  example: Hit;
}

const add = <T>(list: T[], value: T) => {
  if (!list.includes(value)) list.push(value);
};

function addHit(groups: Map<string, Group>, result: CaseResult, hit: Hit): void {
  const [target = "", flow = "", failure = ""] = result.jobId.split(".");
  const { place, where } = hit;
  const key = JSON.stringify([target, failure, place, where]);
  let group = groups.get(key);
  if (!group) {
    const id = `g${groups.size + 1}`;
    const empty = { fields: [], forms: [], flows: [], caseIds: [] };
    group = { id, target, failure, place, where, ...empty, example: hit };
    groups.set(key, group);
  }
  add(group.fields, hit.field);
  add(group.forms, hit.form);
  add(group.flows, flow);
  add(group.caseIds, result.caseId);
}

/** Groups every hit of the saved cases. */
export function plainGroups(results: CaseResult[]): Group[] {
  const groups = new Map<string, Group>();
  for (const result of results) {
    for (const hit of result.hits) addHit(groups, result, hit);
  }
  return [...groups.values()];
}

/** Plain groups that differ only in the failure, joined. Used when there is no model. */
export function sameSpot(groups: Group[]): Group[][] {
  const spots = new Map<string, Group[]>();
  for (const group of groups) {
    const { target, place, where, fields } = group;
    const key = JSON.stringify([target, place, where, [...fields].sort((a, b) => a.localeCompare(b))]);
    spots.set(key, [...(spots.get(key) ?? []), group]);
  }
  return [...spots.values()];
}

const union = (lists: string[][]) => [...new Set(lists.flat())];

/**
 * One leak from the groups that share a cause. The id is also a branch name, and has the
 * night in it, so one night never takes over another night's branch.
 */
export function toLeak(night: string, members: Group[], title?: string): Leak {
  const [first] = members;
  if (!first) throw new Error("A leak needs at least one group");
  const { target, place, failure, where, example } = first;
  const signs = members.map((g) => ({ failure: g.failure, place: g.place, where: g.where }));
  const digest = createHash("sha256").update(JSON.stringify([night, target, signs]));
  return {
    id: `${place}-${failure}-${digest.digest("hex").slice(0, 6)}`,
    title: title ?? `${union(members.map((g) => g.fields)).join(", ")} in ${where}`,
    signs,
    target,
    place,
    failure: union(members.map((g) => [g.failure])).join(", "),
    flows: union(members.map((g) => g.flows)),
    caseIds: union(members.map((g) => g.caseIds)),
    example,
    state: "found",
  };
}
