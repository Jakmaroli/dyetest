import { join } from "node:path";
import { writeFileAtomic } from "../core/files.ts";
import type { Dye } from "../core/types.ts";

/** Longer than the target waits for a silent service. */
const REQUEST_MS = 200_000;

export interface Answer {
  status: number;
  /** The body as a JSON map, or an empty one when it is not JSON. */
  body: Record<string, unknown>;
}

export interface Request {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  json?: object;
  form?: FormData;
}

/** One logged-in browser: it keeps its own cookie. */
export type Client = (label: string, path: string, request?: Request) => Promise<Answer>;

/** What a flow is given. */
export interface FlowContext {
  dye: Dye;
  language: string;
  /** A new browser with no cookie. */
  visitor: () => Client;
  /** Call just before the step where the case's failure should start. */
  arm: () => void;
  /** Call when the app answers that it saved a draft. */
  saved: () => void;
  /** Whether the case has a failure. Then a failed step is expected, not an error. */
  failing: boolean;
}

export type Flow = (context: FlowContext) => Promise<void>;

function jsonMap(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Makes browsers for one case. Every response is saved in `outDir`, headers and body,
 * and its status is added to `statuses`.
 */
export function browsers(baseUrl: string, outDir: string, statuses: number[]): () => Client {
  return () => {
    let cookie = "";
    return async (label, path, { method = "GET", json, form } = {}) => {
      const headers: Record<string, string> = cookie ? { cookie } : {};
      if (json) headers["content-type"] = "application/json";
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: json ? JSON.stringify(json) : (form ?? null),
        signal: AbortSignal.timeout(REQUEST_MS),
      });
      cookie = response.headers.getSetCookie()[0]?.split(";")[0] ?? cookie;
      const bytes = Buffer.from(await response.arrayBuffer());
      statuses.push(response.status);
      const head = [String(response.status), ...[...response.headers].map((h) => h.join(": "))];
      const saved = Buffer.concat([Buffer.from(`${head.join("\n")}\n\n`), bytes]);
      await writeFileAtomic(join(outDir, `${statuses.length}-${label}`), saved);
      return { status: response.status, body: jsonMap(bytes.toString()) };
    };
  };
}

/** Stops the flow when a step that should have worked did not. */
export function expectStatus(answer: Answer, step: string, status = 200): Answer {
  if (answer.status !== status) {
    throw new Error(`${step} answered ${answer.status}, not ${status}`);
  }
  return answer;
}
