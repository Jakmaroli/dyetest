import type { Dye, Hit } from "./types.ts";

/** One run of bytes to look for. */
export interface Pattern {
  field: Hit["field"];
  form: string;
  bytes: Buffer;
}

/** Shorter forms match by accident. */
const MIN_BYTES = 6;

/** Apps cut long text in logs, so a name longer than this is also searched by its start. */
const LONG_NAME = 24;
const START_CHARS = 20;

type Encoded = [form: string, bytes: Buffer];

const text = (form: string, value: string): Encoded => [form, Buffer.from(value)];

/** Characters each common URL encoder leaves alone, besides letters and digits. */
const URL_ENCODERS = [
  { safe: "-_.!~*'()", plusForSpace: false }, // encodeURIComponent
  { safe: "-_.~/", plusForSpace: false }, // Python quote
  { safe: "-_.~", plusForSpace: true }, // Python quote_plus
  { safe: "*-._", plusForSpace: true }, // HTML forms
];

function percent(bytes: Buffer, safe: string, plusForSpace: boolean, upper: boolean): string {
  let out = "";
  for (const byte of bytes) {
    const char = String.fromCharCode(byte);
    if (/[A-Za-z0-9]/.test(char) || safe.includes(char)) out += char;
    else if (plusForSpace && char === " ") out += "+";
    else {
      const hex = byte.toString(16).padStart(2, "0");
      out += `%${upper ? hex.toUpperCase() : hex}`;
    }
  }
  return out;
}

function urlForms(bytes: Buffer): Encoded[] {
  return URL_ENCODERS.flatMap(({ safe, plusForSpace }) =>
    [true, false].map((upper) => text("url", percent(bytes, safe, plusForSpace, upper))),
  );
}

/** With non-ASCII kept as it is, and written as `\uXXXX` in either case. */
function jsonForms(value: string): Encoded[] {
  const quoted = JSON.stringify(value).slice(1, -1);
  const ascii = (upper: boolean) =>
    quoted.replace(/[\u0080-\uffff]/g, (unit) => {
      const hex = unit.charCodeAt(0).toString(16).padStart(4, "0");
      return `\\u${upper ? hex.toUpperCase() : hex}`;
    });
  return [quoted, ascii(false), ascii(true)].map((form) => text("json", form));
}

function htmlForms(value: string): Encoded[] {
  const styles = [
    { quote: "&quot;", apostrophe: "&#x27;" }, // Python html.escape
    { quote: "&#34;", apostrophe: "&#39;" }, // Jinja
    { quote: "&quot;", apostrophe: "&apos;" },
    { quote: "&quot;", apostrophe: "&#39;" },
    { quote: '"', apostrophe: "'" }, // element text, as browsers write it
  ];
  const escaped = styles.map(({ quote, apostrophe }) =>
    value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', quote)
      .replaceAll("'", apostrophe),
  );
  const numeric = [10, 16].flatMap((radix) =>
    escaped.map((form) =>
      form.replace(/[^\u0000-\u007f]/gu, (char) => {
        const code = (char.codePointAt(0) ?? 0).toString(radix);
        return radix === 16 ? `&#x${code};` : `&#${code};`;
      }),
    ),
  );
  return [...escaped, ...numeric].map((form) => text("html", form));
}

/**
 * The Base64 characters that depend only on the value, for each of the three
 * positions it can start at inside a longer encoded run.
 */
function base64Forms(bytes: Buffer): Encoded[] {
  return [0, 1, 2].map((shift) => {
    const encoded = Buffer.concat([Buffer.alloc(shift), bytes]).toString("base64");
    const start = Math.ceil((shift * 8) / 6);
    const end = Math.floor(((shift + bytes.length) * 8) / 6);
    return text(`base64-${shift}`, encoded.slice(start, end));
  });
}

function textForms(value: string): Encoded[] {
  const bytes = Buffer.from(value);
  return [
    ["plain", bytes],
    text("lower", value.toLowerCase()),
    ...urlForms(bytes),
    ...jsonForms(value),
    ...htmlForms(value),
    ...base64Forms(bytes),
  ];
}

/** A clip is binary, so the text-only forms do not apply to it. */
function clipForms(clip: Uint8Array): Encoded[] {
  const bytes = Buffer.from(clip);
  return [["plain", bytes], ...urlForms(bytes), ...base64Forms(bytes)];
}

/** Part of a value, or another spelling of it, in every encoding. */
function variantForms(name: string, value: string): Encoded[] {
  return textForms(value).map(([form, bytes]): Encoded => [
    form === "plain" ? name : `${name}-${form}`,
    bytes,
  ]);
}

function nameForms(value: string): Encoded[] {
  const chars = Array.from(value);
  if (chars.length <= LONG_NAME) return textForms(value);
  return [...textForms(value), ...variantForms("start", chars.slice(0, START_CHARS).join(""))];
}

/** The last 8 digits and the spaced spellings, each in every encoding. */
function phoneForms(phone: string): Encoded[] {
  const variants = [
    ["last8", phone.slice(-8)],
    ["spaced", `${phone.slice(0, 5)} ${phone.slice(5)}`],
    ["spaced", `${phone.slice(0, 3)} ${phone.slice(3, 6)} ${phone.slice(6)}`],
  ] as const;
  return [...textForms(phone), ...variants.flatMap(([name, value]) => variantForms(name, value))];
}

/** Drops short forms, and forms that come out as the same bytes as an earlier one. */
function patterns(field: Hit["field"], forms: Encoded[]): Pattern[] {
  const unique = new Map<string, Pattern>();
  for (const [form, bytes] of forms) {
    const key = bytes.toString("hex");
    if (bytes.length >= MIN_BYTES && !unique.has(key)) unique.set(key, { field, form, bytes });
  }
  return [...unique.values()];
}

/** Everything to look for, except the PIN, which has its own rule. */
export function dyePatterns(dye: Dye): Pattern[] {
  return [
    ...patterns("child", nameForms(dye.child)),
    ...patterns("mother", nameForms(dye.mother)),
    ...patterns("phone", phoneForms(dye.phone)),
    ...patterns("clip", clipForms(dye.clip)),
  ];
}
