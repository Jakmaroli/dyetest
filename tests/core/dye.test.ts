import { describe, expect, it } from "vitest";
import { makeDye } from "../../src/core/dye.ts";

const id = (shape: string, flow = "signup") => `boldidi.${flow}.none.${shape}.en`;

describe("makeDye", () => {
  it("plants the same values for a repeated case", () => {
    expect(makeDye(id("english"))).toEqual(makeDye(id("english")));
  });

  it("gives every case its own names, phone and clip", () => {
    const dyes = Array.from({ length: 1000 }, (_, i) => makeDye(id("english", `flow${i}`)));
    for (const field of ["child", "mother", "phone"] as const) {
      expect(new Set(dyes.map((dye) => dye[field])).size).toBe(dyes.length);
    }
    expect(new Set(dyes.map((dye) => Buffer.from(dye.clip).toString("hex"))).size).toBe(1000);
  });

  it("makes a fake phone and a PIN that is not simple", () => {
    for (let i = 0; i < 500; i++) {
      const { phone, pin } = makeDye(id("english", `flow${i}`));
      expect(phone).toMatch(/^600\d{7}$/);
      expect(pin).toMatch(/^\d{4}$/);
      expect(new Set(pin).size).toBe(4);
      expect("0123456789 9876543210").not.toContain(pin);
    }
  });

  it("shapes the names as the case says", () => {
    expect(makeDye(id("english")).child).toMatch(/^Dye[a-z]+$/);
    expect(makeDye(id("hindi")).mother).toMatch(/^डाई[\u0900-\u097f]+$/);
    expect(makeDye(id("quotes")).child).toMatch(/^Dye"[A-Za-z]+" O'[A-Za-z]+$/);
    expect(makeDye(id("long")).child.length).toBeGreaterThan(80);
  });

  it("makes a small WAV clip", () => {
    const clip = Buffer.from(makeDye(id("english")).clip);
    expect(clip.subarray(0, 4).toString()).toBe("RIFF");
    expect(clip.subarray(8, 12).toString()).toBe("WAVE");
    expect(clip.length).toBeLessThan(2000);
  });

  it.each(["boldidi.signup", id("klingon")])("refuses the case id %s", (caseId) => {
    expect(() => makeDye(caseId)).toThrow("case id");
  });
});
