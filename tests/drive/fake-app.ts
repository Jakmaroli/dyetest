/**
 * A stand-in for Bol Didi, for tests only: the same requests, none of the rules.
 * It logs a failed service's reply and keeps the clip until a visit is confirmed.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { join } from "node:path";

const env = (name: string) => process.env[name] ?? "";
const audio = join(env("DATA_DIR"), "audio");
mkdirSync(audio, { recursive: true });
console.log(`started with token=${env("SONAR_TOKEN")}`);

/** The clip of each visit, by the id this app gave it. A request only looks ids up here. */
const clips = new Map<string, string>();

async function call(service: string, body: string | Buffer): Promise<Response | undefined> {
  try {
    const signal = AbortSignal.timeout(300);
    const sent = typeof body === "string" ? body : new Uint8Array(body);
    const response = await fetch(env(`${service}_URL`), { method: "POST", body: sent, signal });
    if (response.ok) return response;
    console.log(`${service} failed: ${response.status} ${await response.text()}`);
  } catch {
    console.log(`${service} failed: no answer`);
  }
  return undefined;
}

type Result = [status: number, body: object];

/** Runs the three services the way a recording does. */
async function process_(id: string, audioBytes: Buffer): Promise<Result> {
  if (!(await call("STT", audioBytes))) return [502, { detail: "sttFailed" }];
  const llm = await call("LLM", JSON.stringify({ messages: [{ role: "user", content: "note" }] }));
  if (!llm) return [502, { detail: "extractFailed" }];
  const reply = (await llm.json()) as { choices: { message: { content: string } }[] };
  let record: object;
  try {
    record = JSON.parse(reply.choices[0]?.message.content ?? "") as object;
  } catch {
    return [200, { id, unclear: true }];
  }
  await call("TTS", JSON.stringify(record));
  return [200, { id, record }];
}

async function route(method: string, path: string, body: Buffer): Promise<Result> {
  const [, asked = "", action] = /^\/api\/visits\/([^/]+)(\/\w+)?$/.exec(path) ?? [];
  // Our own copy of the id, never the one from the request.
  const id = [...clips.keys()].find((known) => known === asked);
  if (asked && id === undefined) return [404, { detail: "notFound" }];
  if (path === "/api/health") return [200, { ok: true }];
  if (path === "/api/login") return [401, { detail: "wrongPin" }];
  if (path === "/api/visits" && method === "POST") {
    const made = `v${clips.size + 1}`;
    const clip = join(audio, `${made}.wav`);
    clips.set(made, clip);
    writeFileSync(clip, body);
    return process_(made, body);
  }
  if (id !== undefined && action === "/field") return process_(id, body);
  if (id !== undefined && (action === "/confirm" || method === "DELETE")) {
    rmSync(clips.get(id) ?? "", { force: true });
  }
  if (path === "/api/signup") {
    writeFileSync(join(env("DATA_DIR"), "boldidi.sqlite3"), body);
  }
  return [200, { ok: true }];
}

async function read(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

createServer((request, response) => {
  void read(request).then(async (body) => {
    const [status, reply] = await route(request.method ?? "", request.url ?? "", body);
    const cookie = request.url === "/api/signup" ? { "set-cookie": "bd_session=abc; Path=/" } : {};
    // Sent as JSON and never sniffed, so nothing in a reply can run in a browser.
    const type = { "content-type": "application/json", "x-content-type-options": "nosniff" };
    response.writeHead(status, { ...type, ...cookie });
    response.end(JSON.stringify(reply));
  });
}).listen(Number(process.argv[2]), "127.0.0.1");
