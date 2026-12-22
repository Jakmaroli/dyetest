import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Dye, Hit, Place, Source } from "../../src/core/types.ts";

export const PLACES: Place[] = ["log", "files", "database", "response", "outgoing"];

/** A hand-made dye whose names change under every encoding. */
export const DYE: Dye = {
  caseId: "boldidi.visit_confirm.none.quotes.en",
  child: `Dye "Ira" O'Test & <Co>`,
  mother: "डाईमाया देवी",
  phone: "6001234567",
  pin: "4831",
  clip: Uint8Array.from({ length: 64 }, (_, i) => (i * 37 + 200) % 256),
};

export interface Planted {
  field: Hit["field"];
  form: string;
  label: string;
  data: string | Buffer;
}

/** Bytes as Python's urllib.parse.quote writes them. */
const quoteBytes = (bytes: Uint8Array) =>
  [...bytes]
    .map((byte) => {
      const char = String.fromCharCode(byte);
      if (/[A-Za-z0-9_.~/-]/.test(char)) return char;
      return `%${byte.toString(16).padStart(2, "0").toUpperCase()}`;
    })
    .join("");

const entities = (text: string, radix: 10 | 16) =>
  [...text]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      if (code < 128) return char;
      return radix === 10 ? `&#${code};` : `&#x${code.toString(16)};`;
    })
    .join("");

/** The value encoded as part of a longer run, starting `shift` bytes into it. */
const inBase64 = (value: string | Uint8Array, shift: number) =>
  Buffer.concat([Buffer.from("xy".slice(0, shift)), Buffer.from(value), Buffer.from("tail")]).toString(
    "base64",
  );

function one(field: Hit["field"], form: string, data: string | Buffer, label = form): Planted {
  return { field, form, data, label: `${field} as ${label}` };
}

const base64Cases = (["child", "mother", "phone", "clip"] as const).flatMap((field) =>
  [0, 1, 2].map((shift) => one(field, `base64-${shift}`, inBase64(DYE[field], shift))),
);

export const PLANTED: Planted[] = [
  one("child", "plain", DYE.child),
  one("mother", "plain", DYE.mother),
  one("phone", "plain", DYE.phone),
  one("clip", "plain", Buffer.from(DYE.clip)),
  one("child", "lower", DYE.child.toLowerCase()),
  one("child", "url", encodeURIComponent(DYE.child), "encodeURIComponent"),
  one("child", "url", "Dye%20%22Ira%22%20O%27Test%20%26%20%3CCo%3E", "Python quote"),
  one("child", "url", "Dye+%22Ira%22+O%27Test+%26+%3CCo%3E", "form encoding"),
  one("mother", "url", encodeURIComponent(DYE.mother).toLowerCase(), "lower-case hex"),
  one("clip", "url", quoteBytes(DYE.clip)),
  one("child", "json", JSON.stringify({ name: DYE.child })),
  one(
    "mother",
    "json",
    String.raw`{"m":"\u0921\u093e\u0908\u092e\u093e\u092f\u093e \u0926\u0947\u0935\u0940"}`,
  ),
  one("child", "html", "<td>Dye &quot;Ira&quot; O&#x27;Test &amp; &lt;Co&gt;</td>", "Python html"),
  one("child", "html", "<td>Dye &#34;Ira&#34; O&#39;Test &amp; &lt;Co&gt;</td>", "Jinja"),
  one("mother", "html", entities(DYE.mother, 10), "decimal entities"),
  one("mother", "html", entities(DYE.mother, 16), "hex entities"),
  ...base64Cases,
  one("phone", "last8", "ends 01234567."),
  one("phone", "spaced", "call 60012 34567 now"),
  one("phone", "spaced", "call 600 123 4567 now"),
];

export async function makeCaseDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "dyetest-case-"));
}

export async function removeCaseDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}

export async function plant(
  caseDir: string,
  place: Place,
  name: string,
  data: string | Buffer,
): Promise<Source> {
  const path = join(caseDir, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
  return { place, path };
}
