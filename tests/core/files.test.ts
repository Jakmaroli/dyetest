import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writeFileAtomic } from "../../src/core/files.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "dyetest-files-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("writeFileAtomic", () => {
  it("creates parent folders and writes text", async () => {
    const path = join(dir, "a", "b", "plan.json");
    await writeFileAtomic(path, "नमस्ते");
    expect(await readFile(path, "utf8")).toBe("नमस्ते");
  });

  it("replaces a file with bytes and leaves no temporary file", async () => {
    const path = join(dir, "clip.bin");
    await writeFileAtomic(path, "old");
    await writeFileAtomic(path, new Uint8Array([0, 255, 10]));
    expect([...(await readFile(path))]).toEqual([0, 255, 10]);
    expect(await readdir(dir)).toEqual(["clip.bin"]);
  });

  it("removes the temporary file when the rename fails", async () => {
    const path = join(dir, "taken");
    await mkdir(path);
    await expect(writeFileAtomic(path, "data")).rejects.toThrow();
    expect(await readdir(dir)).toEqual(["taken"]);
  });
});
