import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { searchCase } from "../../src/core/detect.ts";
import { makeDye } from "../../src/core/dye.ts";
import { DYE, PLACES, PLANTED, makeCaseDir, plant, removeCaseDir } from "./planted.ts";

let dir: string;

beforeEach(async () => {
  dir = await makeCaseDir();
});

afterEach(async () => {
  await removeCaseDir(dir);
});

describe.each(PLACES)("searchCase in %s", (place) => {
  it.each(PLANTED)("finds $label", async ({ field, form, data }) => {
    const source = await plant(dir, place, `${place}/capture`, data);
    const hits = await searchCase(DYE, dir, [source]);
    expect(hits).toContainEqual(
      expect.objectContaining({ field, form, place, where: `${place}/capture` }),
    );
  });
});

describe("searchCase", () => {
  it.each(["english", "hindi", "quotes", "long"])(
    "finds made %s dye inside a binary file",
    async (shape) => {
      const dye = makeDye(`boldidi.visit_confirm.none.${shape}.hi`);
      const noise = Buffer.from([0, 255, 254, 128, 0, 10, 13, 195]);
      const data = Buffer.concat(
        [dye.child, dye.mother, dye.phone, dye.clip].flatMap((value) => [noise, Buffer.from(value)]),
      );
      const source = await plant(dir, "database", "data/db.sqlite3", data);
      const found = (await searchCase(dye, dir, [source]))
        .filter((hit) => hit.form === "plain")
        .map((hit) => hit.field);
      expect(found).toEqual(["child", "mother", "phone", "clip"]);
    },
  );

  it.each(PLACES)("stays quiet in %s for another case's dye", async (place) => {
    const mine = makeDye("boldidi.visit_confirm.none.hindi.kn");
    const other = makeDye("boldidi.visit_confirm.llm_down.hindi.kn");
    expect(other.pin).not.toBe(mine.pin);
    const values = [other.child, other.mother, other.phone, other.pin];
    const text = values
      .flatMap((value) => [
        value,
        value.toLowerCase(),
        encodeURIComponent(value),
        JSON.stringify(value),
        Buffer.from(value).toString("base64"),
      ])
      .join("\n");
    const sources = [
      await plant(dir, place, "text", text),
      await plant(dir, place, "clip.wav", Buffer.from(other.clip)),
    ];
    expect(await searchCase(mine, dir, sources)).toEqual([]);
  });

  it("skips forms shorter than 6 bytes", async () => {
    const source = await plant(dir, "log", "app.log", "Ab ab QWI= 12345");
    const short = { ...DYE, child: "Ab", mother: "Ab", phone: "12345", pin: "9999" };
    expect(await searchCase(short, dir, [source])).toEqual([]);
  });

  it("replaces random ids in the path", async () => {
    const name = "data/clips/3f2b8c1e-9a4d-4e2b-8f11-0c5d6e7f8a9b/v_9f86d081884c.wav";
    const source = await plant(dir, "files", name, DYE.phone);
    const [hit] = await searchCase(DYE, dir, [source]);
    expect(hit?.where).toBe("data/clips/<id>/v_<id>.wav");
  });

  it("keeps at most 120 characters around the match", async () => {
    const text = `${"क".repeat(300)}\n${DYE.phone}\0${"z".repeat(300)}`;
    const source = await plant(dir, "log", "app.log", text);
    const [hit] = await searchCase(DYE, dir, [source]);
    expect([...(hit?.excerpt ?? "")]).toHaveLength(120);
    expect(hit?.excerpt).toContain(`क ${DYE.phone}·z`);
  });

  it("cuts a match that is longer than the excerpt", async () => {
    const dye = makeDye("boldidi.signup.none.long.en");
    const source = await plant(dir, "log", "app.log", `name=${dye.child.repeat(2)}`);
    const [hit] = await searchCase({ ...dye, child: dye.child.repeat(2) }, dir, [source]);
    expect([...(hit?.excerpt ?? "")]).toHaveLength(120);
  });

  it("fails when a captured file is missing", async () => {
    const source = { place: "log" as const, path: `${dir}/nope.log` };
    await expect(searchCase(DYE, dir, [source])).rejects.toThrow("ENOENT");
  });
});

describe("the PIN rule", () => {
  const pinHits = async (place: (typeof PLACES)[number], text: string) => {
    const source = await plant(dir, place, "capture", text);
    return (await searchCase(DYE, dir, [source])).filter((hit) => hit.field === "pin");
  };

  it.each(["log", "response"] as const)("finds the PIN in %s", async (place) => {
    for (const text of ["4831", "pin=4831", '{"pin":"4831"}', "4831 rejected"]) {
      expect(await pinHits(place, text)).toHaveLength(1);
    }
  });

  it.each(["files", "database", "outgoing"] as const)("ignores the PIN in %s", async (place) => {
    expect(await pinHits(place, "pin=4831")).toEqual([]);
  });

  it("needs non-digits on both sides", async () => {
    expect(await pinHits("log", "14831 48310 6004831999")).toEqual([]);
  });

  it("looks past a match inside a longer number", async () => {
    const [hit] = await pinHits("log", "id 148319 pin 4831.");
    expect(hit?.excerpt).toBe("id 148319 pin 4831.");
  });
});
