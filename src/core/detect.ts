import { readFile } from "node:fs/promises";
import { relative, sep } from "node:path";
import { dyePatterns, type Pattern } from "./forms.ts";
import type { Dye, Hit, Place, Policy, Rule, Source } from "./types.ts";

const EXCERPT_CHARS = 120;
const PIN_PLACES: ReadonlySet<Place> = new Set(["log", "response"]);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** A run of 8 or more hex characters with at least one digit in it. */
const HEX_ID = /(?<![a-z0-9])(?=[a-f]*\d)[0-9a-f]{8,}(?![a-z0-9])/gi;

function wherePath(caseDir: string, path: string): string {
  const parts = relative(caseDir, path).split(sep).join("/");
  return parts.replace(UUID, "<id>").replace(HEX_ID, "<id>");
}

/** Turns a few bytes into readable characters. The search itself never decodes. */
function readable(bytes: Buffer): string[] {
  const decoded = new TextDecoder().decode(bytes);
  return Array.from(decoded.replace(/[\t\r\n]/g, " ").replace(/[\p{Cc}\uFFFD]/gu, "·"));
}

/** At most 120 characters, with the match in the middle where there is room. */
function excerptAt(data: Buffer, at: number, length: number): string {
  const reach = EXCERPT_CHARS * 4; // a character is at most 4 bytes
  const match = readable(data.subarray(at, at + Math.min(length, reach))).slice(0, EXCERPT_CHARS);
  const before = readable(data.subarray(Math.max(0, at - reach), at));
  const after = readable(data.subarray(at + length, at + length + reach));
  const spare = EXCERPT_CHARS - match.length;
  const left = Math.min(before.length, Math.max(Math.floor(spare / 2), spare - after.length));
  const lead = before.slice(before.length - left);
  return [...lead, ...match, ...after.slice(0, spare - left)].join("");
}

const isDigit = (byte: number | undefined) => byte !== undefined && byte >= 0x30 && byte <= 0x39;

/** The first place the PIN stands on its own, not inside a longer number. */
function findPin(data: Buffer, pin: Buffer): number {
  let at = data.indexOf(pin);
  while (at >= 0 && (isDigit(data[at - 1]) || isDigit(data[at + pin.length]))) {
    at = data.indexOf(pin, at + 1);
  }
  return at;
}

async function searchFile(
  patterns: Pattern[],
  pin: Buffer,
  caseDir: string,
  { place, path }: Source,
): Promise<Hit[]> {
  const data = await readFile(path);
  const where = wherePath(caseDir, path);
  const hits: Hit[] = [];
  const add = (field: Hit["field"], form: string, at: number, length: number) => {
    if (at < 0) return;
    hits.push({ field, place, where, form, excerpt: excerptAt(data, at, length) });
  };
  for (const { field, form, bytes } of patterns) add(field, form, data.indexOf(bytes), bytes.length);
  if (PIN_PLACES.has(place)) add("pin", "plain", findPin(data, pin), pin.length);
  return hits;
}

/**
 * Byte-searches every captured file for every form of the dye. Reports the first
 * match of each form in each file. A file that cannot be read is an error.
 */
export async function searchCase(dye: Dye, caseDir: string, sources: Source[]): Promise<Hit[]> {
  const patterns = dyePatterns(dye);
  const pin = Buffer.from(dye.pin);
  const hits: Hit[] = [];
  for (const source of sources) {
    hits.push(...(await searchFile(patterns, pin, caseDir, source)));
  }
  return hits;
}

function covers(rule: Rule, hit: Hit): boolean {
  return (
    rule.field === hit.field && rule.place === hit.place && hit.where.startsWith(rule.where ?? "")
  );
}

/**
 * The hits that are leaks after `flow` has ended: those the allowed list does not
 * permit, and those a rule says must be gone by now.
 */
export function findLeaks(hits: Hit[], policy: Policy, flow: string): Hit[] {
  return hits.filter(
    (hit) =>
      !policy.allowed.some((rule) => covers(rule, hit)) ||
      policy.gone.some((rule) => rule.flows.includes(flow) && covers(rule, hit)),
  );
}
