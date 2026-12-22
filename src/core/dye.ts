import { createHash } from "node:crypto";
import type { Dye } from "./types.ts";

/** Gives the same run of bytes every time for the same seed. */
function hashBytes(seed: string, length: number): Buffer {
  const blocks: Buffer[] = [];
  for (let block = 0; block * 32 < length; block++) {
    blocks.push(createHash("sha256").update(`${seed}|${block}`).digest());
  }
  return Buffer.concat(blocks).subarray(0, length);
}

interface Alphabet {
  consonants: string;
  vowels: string[];
}

const LATIN: Alphabet = { consonants: "bdfgjklmnprstvyz", vowels: ["a", "e", "i", "o", "u"] };
const DEVANAGARI: Alphabet = { consonants: "कगजटडतदनपबमयरलवस", vowels: ["ा", "ि", "ी", "ु", "ो"] };

function word(seed: string, syllables: number, alphabet = LATIN): string {
  const bytes = hashBytes(seed, syllables * 2);
  let out = "";
  for (let i = 0; i < bytes.length; i += 2) {
    out += alphabet.consonants.charAt(bytes.readUInt8(i) % alphabet.consonants.length);
    out += alphabet.vowels[bytes.readUInt8(i + 1) % alphabet.vowels.length] ?? "";
  }
  return out;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Every name starts with "Dye" (or "डाई"), so nobody mistakes it for a real one. */
const SHAPES = new Map<string, (seed: string) => string>([
  ["english", (seed) => `Dye${word(seed, 4)}`],
  ["hindi", (seed) => `डाई${word(seed, 4, DEVANAGARI)}`],
  ["quotes", (seed) => `Dye"${capital(word(seed, 3))}" O'${capital(word(`${seed}|2`, 3))}`],
  ["long", (seed) => `Dye${Array.from({ length: 12 }, (_, i) => word(`${seed}|${i}`, 4)).join(" ")}`],
]);

/** "600" followed by seven digits from the hash. */
function fakePhone(seed: string): string {
  const number = hashBytes(seed, 4).readUInt32BE() % 10_000_000;
  return `600${String(number).padStart(7, "0")}`;
}

/** Four different digits that are not a straight run. */
function fakePin(seed: string): string {
  for (let attempt = 0; ; attempt++) {
    const number = hashBytes(`${seed}|${attempt}`, 4).readUInt32BE() % 10_000;
    const pin = String(number).padStart(4, "0");
    const isRun = "0123456789".includes(pin) || "9876543210".includes(pin);
    if (new Set(pin).size === 4 && !isRun) return pin;
  }
}

/** A short mono 16-bit WAV of noise, small enough to sit in one database page. */
function fakeClip(seed: string): Uint8Array {
  const samples = hashBytes(seed, 1024);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // one channel
  header.writeUInt32LE(8000, 24); // samples a second
  header.writeUInt32LE(16_000, 28); // bytes a second
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.length, 40);
  return new Uint8Array(Buffer.concat([header, samples]));
}

/** Makes the dye for `target.flow.failure.shape.language`, from the case id alone. */
export function makeDye(caseId: string): Dye {
  const parts = caseId.split(".");
  const name = SHAPES.get(parts[3] ?? "");
  if (parts.length !== 5 || !name) throw new Error(`Not a case id: ${caseId}`);
  return {
    caseId,
    child: name(`${caseId}|child`),
    mother: name(`${caseId}|mother`),
    phone: fakePhone(`${caseId}|phone`),
    pin: fakePin(`${caseId}|pin`),
    clip: fakeClip(`${caseId}|clip`),
  };
}
