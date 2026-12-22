import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { searchCase } from "../../src/core/detect.ts";
import { dyePatterns } from "../../src/core/forms.ts";
import { DYE, makeCaseDir, plant, removeCaseDir } from "./planted.ts";

let dir: string;

beforeEach(async () => {
  dir = await makeCaseDir();
});

afterEach(async () => {
  await removeCaseDir(dir);
});

const LONG = `Dye "Ira" डाई & more ${"abcdefgh ".repeat(8)}`;
const START = Array.from(LONG).slice(0, 20).join("");
const base64 = (shift: number) =>
  Buffer.from(`${"xy".slice(0, shift)}${START}tail`).toString("base64");

const CUT: [form: string, data: string][] = [
  ["start", `name=${START}...`],
  ["start-lower", START.toLowerCase()],
  ["start-url", encodeURIComponent(START)],
  ["start-json", JSON.stringify(START)],
  ["start-html", "Dye &quot;Ira&quot; डाई &amp; more"],
  ["start-base64-0", base64(0)],
  ["start-base64-1", base64(1)],
  ["start-base64-2", base64(2)],
];

describe("long names cut short", () => {
  it.each(["child", "mother"] as const)("finds the start of a long %s name", async (field) => {
    for (const [form, data] of CUT) {
      const source = await plant(dir, "log", "app.log", data);
      const hits = await searchCase({ ...DYE, [field]: LONG }, dir, [source]);
      expect(hits).toContainEqual(expect.objectContaining({ field, form }));
    }
  });

  it("only adds the start for names longer than 24 characters", () => {
    const starts = (child: string) =>
      dyePatterns({ ...DYE, child }).filter(({ form }) => form.startsWith("start"));
    expect(starts("क".repeat(24))).toEqual([]);
    expect(starts("क".repeat(25))[0]?.bytes.toString()).toBe("क".repeat(20));
  });
});
