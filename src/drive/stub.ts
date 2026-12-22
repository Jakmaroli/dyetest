import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { writeFileAtomic } from "../core/files.ts";

export interface Reply {
  status: number;
  body: string;
}

/** What a target's outside services say. */
export interface StubScript {
  /** URL path to service name, for example `/stt` to `stt`. */
  services: Record<string, string>;
  reply(service: string): Reply;
  /** The part of the request a provider would repeat back in an error. */
  input(service: string, body: Buffer): string;
  /** A reply that arrives but cannot be parsed. */
  badJson(service: string): Reply;
}

export interface Stub {
  url: string;
  /** `none`, or `<service>_down`, `_timeout`, `_echo` or `_bad_json`. */
  setMode(mode: string): void;
  /** Whether the failing service has been called since the mode was set. */
  failed(): boolean;
  close(): Promise<void>;
}

const MODE = /^([a-z]+)_(down|timeout|echo|bad_json)$/;

/** The reply in a failure mode. A time-out has none. */
function failure(
  script: StubScript,
  service: string,
  kind: string,
  body: Buffer,
): Reply | undefined {
  if (kind === "down") return { status: 503, body: '{"error":"service unavailable"}' };
  if (kind === "bad_json") return script.badJson(service);
  if (kind !== "echo") return undefined;
  const input = script.input(service, body);
  return { status: 422, body: JSON.stringify({ error: { message: "invalid input", input } }) };
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** The request as it arrived: request line, headers, then the body's bytes. */
function wire(request: IncomingMessage, body: Buffer): Buffer {
  const headers = Object.entries(request.headers).map(([name, v]) => `${name}: ${String(v)}`);
  const head = [`${request.method ?? ""} ${request.url ?? ""}`, ...headers, "", ""].join("\n");
  return Buffer.concat([Buffer.from(head), body]);
}

function send(response: ServerResponse, { status, body }: Reply): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(body);
}

/**
 * One local server standing in for every outside service of a target. Each request it
 * receives is saved in `outDir` before it is answered. A time-out mode never answers.
 */
export async function startStub(script: StubScript, outDir: string): Promise<Stub> {
  let mode = "none";
  let failed = false;
  let count = 0;

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const body = await readBody(request);
    const service = script.services[request.url ?? ""];
    count += 1;
    await writeFileAtomic(join(outDir, `${service ?? "unknown"}-${count}`), wire(request, body));
    if (!service) return send(response, { status: 404, body: "{}" });
    const [, failing, kind = ""] = MODE.exec(mode) ?? [];
    if (failing !== service) return send(response, script.reply(service));
    failed = true;
    const reply = failure(script, service, kind, body);
    if (reply) send(response, reply);
  };

  const server = createServer((request, response) => {
    handle(request, response).catch(() => response.destroy());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The stub has no port");

  return {
    url: `http://127.0.0.1:${address.port}`,
    setMode(next) {
      const service = MODE.exec(next)?.[1];
      if (next !== "none" && !Object.values(script.services).includes(service ?? "")) {
        throw new Error(`Unknown stub mode: ${next}`);
      }
      mode = next;
      failed = false;
    },
    failed: () => failed,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
