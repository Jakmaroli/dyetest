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

let visits = 0;
const clip = (id: string) => join(audio, `${id}.wav`);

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

type Result = [status: number, body: object | string];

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
  const [, id = "", action] = /^\/api\/visits\/([^/]+)(\/\w+)?$/.exec(path) ?? [];
  if (path === "/api/health") return [200, { ok: true }];
  if (path === "/api/login") return [401, { detail: "wrongPin" }];
  if (path === "/api/visits" && method === "POST") {
    visits += 1;
    writeFileSync(clip(`v${visits}`), body);
    return process_(`v${visits}`, body);
  }
  if (action === "/field") return process_(id, body);
  if (action === "/confirm" || method === "DELETE") rmSync(clip(id), { force: true });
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
    const headers = request.url === "/api/signup" ? { "set-cookie": "bd_session=abc; Path=/" } : {};
    response.writeHead(status, headers);
    response.end(typeof reply === "string" ? reply : JSON.stringify(reply));
  });
}).listen(Number(process.argv[2]), "127.0.0.1");
