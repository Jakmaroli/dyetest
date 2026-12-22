import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type { GoneRule, Policy, Rule } from "../core/types.ts";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Everything `target.yaml` says about one app. */
export interface TargetPack {
  name: string;
  codeDirEnv: string;
  command: string[];
  ready: string;
  database: string;
  env: Record<string, string>;
  flows: string[];
  failureFlows: string[];
  failures: string[];
  shapes: string[];
  languages: string[];
  policy: Policy;
  /** Runs the target's own tests. */
  test?: string[];
  /** Where fix branches are pushed. Given together with `sonarProjectKey`. */
  remote?: string;
  /** The target's project in SonarQube Cloud. */
  sonarProjectKey?: string;
  /** What each flow does, in a sentence, for the fixer. */
  about?: Record<string, string>;
}

export interface CaseParts {
  flow: string;
  failure: string;
  language: string;
  jobId: string;
}

type Fields = Record<string, unknown>;

function fields(value: unknown, what: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${what} must be a map`);
  }
  return value as Fields;
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string") throw new Error(`${what} must be text`);
  return value;
}

function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${what} must be a list`);
  return value;
}

const texts = (value: unknown, what: string) => list(value, what).map((v) => text(v, what));

const FIELDS = ["child", "mother", "phone", "pin", "clip"];
const PLACES = ["log", "files", "database", "response", "outgoing"];

function oneOf(value: unknown, names: string[], what: string): string {
  const name = text(value, what);
  if (!names.includes(name)) throw new Error(`${what} cannot be ${name}`);
  return name;
}

function rule(value: unknown): Rule {
  const from = fields(value, "A rule");
  return {
    field: oneOf(from["field"], FIELDS, "field") as Rule["field"],
    place: oneOf(from["place"], PLACES, "place") as Rule["place"],
    ...(from["where"] === undefined ? {} : { where: text(from["where"], "where") }),
  };
}

function goneRule(value: unknown): GoneRule {
  const { flows, failures } = fields(value, "A rule");
  return {
    ...rule(value),
    flows: texts(flows, "flows"),
    ...(failures === undefined ? {} : { failures: texts(failures, "failures") }),
  };
}

function textMap(value: unknown, what: string): Record<string, string> {
  const entries = Object.entries(fields(value, what));
  return Object.fromEntries(entries.map(([name, v]) => [name, text(v, name)]));
}

function publishing(from: Fields): Pick<TargetPack, "remote" | "sonarProjectKey"> {
  const { remote, sonarProjectKey } = from;
  if (remote === undefined && sonarProjectKey === undefined) return {};
  return {
    remote: text(remote, "remote"),
    sonarProjectKey: text(sonarProjectKey, "sonarProjectKey"),
  };
}

export function parseTarget(yaml: string): TargetPack {
  const from = fields(parse(yaml), "target.yaml");
  return {
    ...publishing(from),
    ...(from["test"] === undefined ? {} : { test: texts(from["test"], "test") }),
    ...(from["about"] === undefined ? {} : { about: textMap(from["about"], "about") }),
    name: text(from["name"], "name"),
    codeDirEnv: text(from["codeDirEnv"], "codeDirEnv"),
    command: texts(from["command"], "command"),
    ready: text(from["ready"], "ready"),
    database: text(from["database"], "database"),
    env: textMap(from["env"], "env"),
    flows: texts(from["flows"], "flows"),
    failureFlows: texts(from["failureFlows"], "failureFlows"),
    failures: texts(from["failures"], "failures"),
    shapes: texts(from["shapes"], "shapes"),
    languages: texts(from["languages"], "languages"),
    policy: {
      allowed: list(from["allowed"], "allowed").map(rule),
      gone: list(from["gone"], "gone").map(goneRule),
    },
  };
}

export async function loadTarget(name: string): Promise<TargetPack> {
  return parseTarget(await readFile(join(ROOT, "targets", name, "target.yaml"), "utf8"));
}

/**
 * Splits `target.flow.failure.shape.language`, refusing anything the pack does not list.
 * A later pass ends in `~<number>`, which only changes the dye.
 */
export function parseCaseId(pack: TargetPack, caseId: string): CaseParts {
  const id = caseId.replace(/~[2-9]$|~[1-9]\d+$/, "");
  const [target, flow = "", failure = "", shape = "", language = "", extra] = id.split(".");
  const known =
    extra === undefined &&
    target === pack.name &&
    pack.flows.includes(flow) &&
    pack.failures.includes(failure) &&
    pack.shapes.includes(shape) &&
    pack.languages.includes(language) &&
    (failure === "none" || pack.failureFlows.includes(flow));
  if (!known) throw new Error(`Not a case of ${pack.name}: ${caseId}`);
  return { flow, failure, language, jobId: `${pack.name}.${flow}.${failure}` };
}
