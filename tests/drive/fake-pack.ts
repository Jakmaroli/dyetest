import { fileURLToPath } from "node:url";
import { loadTarget, type TargetPack } from "../../src/drive/target.ts";

const FAKE = fileURLToPath(new URL("fake-app.ts", import.meta.url));

/** The Bol Didi pack, started as the fake app. It publishes nowhere. */
export async function fakePack(): Promise<TargetPack> {
  const pack = await loadTarget("boldidi");
  // So that no test can ever push to the real repository.
  delete pack.remote;
  delete pack.sonarProjectKey;
  return { ...pack, command: [process.execPath, FAKE, "{port}"] };
}
