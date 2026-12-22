import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vitest";
import { startApp } from "../../src/drive/app.ts";
import { fakePack } from "./fake-pack.ts";

const FAKE = fileURLToPath(new URL("fake-app.ts", import.meta.url));
let root = "";
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it("finds the app's program outside a worktree that does not have it", async () => {
  root = await mkdtemp(join(tmpdir(), "dyetest-programs-"));
  const programs = join(root, "original");
  const tree = join(root, "tree");
  await mkdir(join(programs, "bin"), { recursive: true });
  await mkdir(tree);
  const run = join(programs, "bin", "run");
  await writeFile(run, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$1"\n`);
  await chmod(run, 0o755);

  const pack = { ...(await fakePack()), command: ["bin/run", "{port}"] };
  const app = await startApp(pack, {
    codeDir: tree,
    programDir: programs,
    caseDir: join(root, "case"),
    stubUrl: "http://127.0.0.1:1",
  });
  await app.stop();
  expect(app.url).toContain("127.0.0.1");
});
