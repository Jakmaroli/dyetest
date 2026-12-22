import { readFile } from "node:fs/promises";
import { relative, sep } from "node:path";
import { dyePatterns, type Pattern } from "./forms.ts";
import type { Dye, GoneRule, Hit, Outcome, Place, Policy, Rule, Source } from "./types.ts";

const EXCERPT_CHARS = 120;
const PIN_PLACES: ReadonlySet<Place> = new Set(["log", "response"]);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** A run of 8 or more hex characters with at least one digit in it. */
const HEX_ID = /(?<![a-z0-9])(?=[a-f]*\d)[0-9a-f]{8,}(?![a-z0-9])/gi;

interface Range {
  field: Hit["field"];
  at: number;
  end: number;
}

function occurrences(data: Buffer, field: Hit["field"], bytes: Buffer): Range[] {
  const found: Range[] = [];
  for (let at = data.indexOf(bytes); at >= 0; at = data.indexOf(bytes, at + 1)) {
    found.push({ field, at, end: at + bytes.length });
  }
  return found;
}

/** Replaces each run of dye with the name of its field. Overlapping runs become one. */
function redact(data: Buffer, ranges: Range[]): string {
  const parts: string[] = [];
  let done = 0;
  for (const { field, at, end } of ranges.sort((a, b) => a.at - b.at || b.end - a.end)) {
    if (at >= done) parts.push(data.toString("utf8", done, at), `<${field}>`);
    done = Math.max(done, end);
  }
  parts.push(data.toString("utf8", done));
  return parts.join("");
}

/** The path with dye and random ids taken out, so it is safe to print. */
function wherePath(patterns: Pattern[], pin: Buffer, name: Buffer): string {
  const dye = patterns.flatMap(({ field, bytes }) => occurrences(name, field, bytes));
  const plain = redact(name, dye).replace(UUID, "<id>").replace(HEX_ID, "<id>");
  const rest = Buffer.from(plain);
  const pins = occurrences(rest, "pin", pin).filter(
    ({ at, end }) => !isDigit(rest[at - 1]) && !isDigit(rest[end]),
  );
  return redact(rest, pins);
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
  const name = Buffer.from(relative(caseDir, path).split(sep).join("/"));
  const where = wherePath(patterns, pin, name);
  const hits: Hit[] = [];
  const add = (field: Hit["field"], form: string, at: number, length: number, from = data) => {
    if (at < 0) return;
    hits.push({ field, place, where, form, excerpt: excerptAt(from, at, length) });
  };
  for (const { field, form, bytes } of patterns) add(field, form, data.indexOf(bytes), bytes.length);
  if (PIN_PLACES.has(place)) add("pin", "plain", findPin(data, pin), pin.length);

  const named = new Set<Hit["field"]>();
  for (const { field, bytes } of patterns) {
    const at = name.indexOf(bytes);
    if (at < 0 || named.has(field)) continue;
    named.add(field);
    add(field, "file-name", at, bytes.length, name);
  }
  if (PIN_PLACES.has(place)) add("pin", "file-name", findPin(name, pin), pin.length, name);
  return hits;
}

/**
 * Byte-searches every captured file, and its path, for every form of the dye. Reports
 * the first match of each form in each file, and one match per field in each path. A file that cannot be read is an error.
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

function applies({ flows, failures }: GoneRule, { flow, failure, saved }: Outcome): boolean {
  if (!flows.includes(flow)) return false;
  return failures === undefined || (!saved && failures.includes(failure));
}

/**
 * The hits that are leaks after a case has ended: those the allowed list does not
 * permit, and those a rule says must be gone by now.
 */
export function findLeaks(hits: Hit[], policy: Policy, outcome: Outcome): Hit[] {
  return hits.filter(
    (hit) =>
      !policy.allowed.some((rule) => covers(rule, hit)) ||
      policy.gone.some((rule) => applies(rule, outcome) && covers(rule, hit)),
  );
}
