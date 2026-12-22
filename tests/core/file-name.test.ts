import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { searchCase } from "../../src/core/detect.ts";
import { DYE, PLACES, makeCaseDir, plant, removeCaseDir } from "./planted.ts";

let dir: string;

beforeEach(async () => {
  dir = await makeCaseDir();
});

afterEach(async () => {
  await removeCaseDir(dir);
});

const search = async (place: (typeof PLACES)[number], name: string) =>
  searchCase(DYE, dir, [await plant(dir, place, name, "nothing here")]);

describe("dye in a file's path", () => {
  it.each(PLACES)("is found in %s and kept out of where", async (place) => {
    const hits = await search(place, `data/${DYE.mother}/v_${DYE.phone}.wav`);
    expect(hits.map(({ field, form, where }) => ({ field, form, where }))).toEqual([
      { field: "mother", form: "file-name", where: "data/<mother>/v_<phone>.wav" },
      { field: "phone", form: "file-name", where: "data/<mother>/v_<phone>.wav" },
    ]);
  });

  it("is found in an encoded form", async () => {
    const [hit] = await search("files", encodeURIComponent(DYE.mother));
    expect(hit).toMatchObject({ field: "mother", form: "file-name", where: "<mother>" });
  });

  it("is kept out of where for hits inside the file too", async () => {
    const source = await plant(dir, "files", `${DYE.phone}.txt`, DYE.mother);
    const hits = await searchCase(DYE, dir, [source]);
    expect(hits.length).toBeGreaterThan(1);
    expect(new Set(hits.map((hit) => hit.where))).toEqual(new Set(["<phone>.txt"]));
  });

  it("follows the PIN rule and never prints the PIN", async () => {
    const [hit] = await search("log", `pin-${DYE.pin}.log`);
    expect(hit).toMatchObject({ field: "pin", form: "file-name", where: "pin-<pin>.log" });
    expect(await search("files", `pin-${DYE.pin}.txt`)).toEqual([]);
    const [other] = await search("files", `${DYE.phone}-${DYE.pin}`);
    expect(other?.where).toBe("<phone>-<pin>");
  });
});
