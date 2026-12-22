/** A night of the fake app in a process of its own, so a test can kill it. */
import { join } from "node:path";
import { runNight } from "../../src/crew/night.ts";
import { nightPack } from "./night-pack.ts";

const root = process.argv[2] ?? "";
const pack = await nightPack();
process.exitCode = await runNight({
  name: "plug",
  targets: ["boldidi"],
  hours: 0,
  runsDir: root,
  workDir: join(root, "work"),
  env: { BOLDIDI_DIR: root },
  load: () => Promise.resolve(pack),
});
