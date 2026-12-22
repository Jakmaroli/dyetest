/**
 * Triage: an Omega agent says which plain groups share one cause. It never decides what
 * is a leak: every group stays in exactly one leak, whatever the model answers.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import {
  agent,
  createOmega,
  createProviderFromModel,
  type JsonObject,
  type ModelProvider,
} from "@future-agi/omega-core";
import { writeFileAtomic } from "../core/files.ts";
import { logEvent } from "../core/log.ts";
import type { Leak } from "../core/types.ts";
import { plainGroups, toLeak, type Group } from "./groups.ts";
import { nightPaths, readResults } from "./records.ts";

const MODEL_MS = 120_000;
const TITLE_CHARS = 100;

const INSTRUCTIONS = `You group data leaks by cause.
Each group you get is fake customer data that a byte search found somewhere it must not be.
Put groups in one entry only when one defect in the app would explain all of them.
Only groups with the same target and place may share an entry.
Every group id must be in exactly one entry.
Give each entry a short title that says what was found and where. Do not suggest a fix.`;

const SCHEMA: JsonObject = {
  type: "object",
  required: ["leaks"],
  additionalProperties: false,
  properties: {
    leaks: {
      type: "array",
      items: {
        type: "object",
        required: ["groups", "title"],
        additionalProperties: false,
        properties: {
          groups: { type: "array", items: { type: "string" } },
          title: { type: "string" },
        },
      },
    },
  },
};

interface Answer {
  leaks: { groups: string[]; title: string }[];
}

/** What the model is shown: the hits and the flow names, never any code. */
function shown(groups: Group[]): string {
  const rows = groups.map(({ caseIds, example, ...group }) => ({
    ...group,
    cases: caseIds.length,
    excerpt: example.excerpt,
  }));
  return JSON.stringify(rows);
}

/** The groups of each entry, or an error if the reply loses, repeats or mixes any. */
export function membersOf(groups: Group[], { leaks }: Answer) {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const members = leaks.map(({ groups: ids, title }) => ({
    title: title.replace(/\s+/g, " ").trim().slice(0, TITLE_CHARS),
    groups: ids.map((id) => {
      const group = byId.get(id);
      if (!group) throw new Error(`the reply has an unknown or repeated group ${id}`);
      byId.delete(id);
      return group;
    }),
  }));
  if (byId.size > 0) throw new Error(`the reply left out ${[...byId.keys()].join(", ")}`);
  for (const { groups: entry } of members) {
    if (new Set(entry.map((g) => `${g.target} ${g.place}`)).size !== 1) {
      throw new Error("the reply mixed targets or places");
    }
  }
  return members;
}

async function ask(groups: Group[], provider: ModelProvider) {
  const triager = agent({
    name: "triage",
    model: provider.id,
    instructions: INSTRUCTIONS,
    output: { schema: SCHEMA },
    tools: [],
  });
  const app = createOmega({ providers: [provider], agents: [triager] });
  const signal = AbortSignal.timeout(MODEL_MS);
  const { value } = await app.runJson<Answer>("triage", shown(groups), { signal });
  return membersOf(groups, value);
}

export interface TriageOptions {
  name: string;
  /** The night's folder. */
  dir: string;
  env: NodeJS.ProcessEnv;
  /** Builds the model. The default reads TRIAGE_MODEL. */
  provider?: () => ModelProvider;
}

function modelFrom(env: NodeJS.ProcessEnv): () => ModelProvider {
  return () => {
    const model = env["TRIAGE_MODEL"];
    if (!model) throw new Error("TRIAGE_MODEL is not set");
    return createProviderFromModel(model);
  };
}

async function group(options: TriageOptions, groups: Group[]): Promise<Leak[]> {
  const { name, dir, env } = options;
  const log = (message: string) => logEvent(nightPaths(dir).log, "triage", message);
  if (groups.length === 0) return [];
  try {
    const members = await ask(groups, (options.provider ?? modelFrom(env))());
    log(`grouped ${groups.length} plain groups into ${members.length} leaks`);
    return members.map((entry) => toLeak(name, entry.groups, entry.title || undefined));
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    log(`model unavailable or reply invalid, using plain grouping: ${why.slice(0, 300)}`);
    return groups.map((one) => toLeak(name, [one]));
  }
}

export const leaksPath = (dir: string) => nightPaths(dir).leaks;

export async function readLeaks(dir: string): Promise<Leak[] | undefined> {
  if (!existsSync(leaksPath(dir))) return undefined;
  return JSON.parse(await readFile(leaksPath(dir), "utf8")) as Leak[];
}

export async function saveLeaks(dir: string, leaks: Leak[]): Promise<void> {
  await writeFileAtomic(leaksPath(dir), JSON.stringify(leaks, null, 2));
}

/** The night's leaks, from the first pass. They are grouped once and then saved. */
export async function triage(options: TriageOptions): Promise<Leak[]> {
  const saved = await readLeaks(options.dir);
  if (saved) return saved;
  const firstPass = readResults(options.dir).filter(({ caseId }) => !caseId.includes("~"));
  const leaks = await group(options, plainGroups(firstPass));
  await saveLeaks(options.dir, leaks);
  return leaks;
}
