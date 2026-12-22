import type { Dye } from "../../src/core/types.ts";
import type { StubScript } from "../../src/drive/stub.ts";

/** The visit the worker "speaks" in this case. */
export function visitRecord({ child, mother }: Dye) {
  return {
    mother_name: mother,
    child_name: child,
    age_months: 11,
    weight_kg: 8.6,
    height_cm: 72,
    vaccines_done: ["BCG"],
    vaccines_pending: ["Measles"],
    nutrition_status: null,
  };
}

const ok = (body: object) => ({ status: 200, body: JSON.stringify(body) });

const chat = (content: string) => ok({ choices: [{ message: { content } }] });

/** The user's message in a chat request, which here is the transcript. */
function userMessage(body: Buffer): string {
  const request = JSON.parse(body.toString()) as {
    messages: { role: string; content: string }[];
  };
  return request.messages.find(({ role }) => role === "user")?.content ?? "";
}

/** Speech-to-text, the language model and text-to-speech, shaped as Bol Didi reads them. */
export function stubScript(dye: Dye): StubScript {
  const transcript = `${dye.mother} ka bachcha ${dye.child}, 11 months, 8.6 kilo, BCG done`;
  const record = JSON.stringify(visitRecord(dye));
  return {
    services: { "/stt": "stt", "/llm": "llm", "/tts": "tts" },
    reply(service) {
      if (service === "stt") return ok({ transcript });
      if (service === "llm") return chat(record);
      return ok({ audios: [Buffer.from("fake speech").toString("base64")] });
    },
    input: (service, body) => (service === "llm" ? userMessage(body) : body.toString()),
    // The model's answer is cut off inside the JSON it was asked for.
    badJson: () => chat(record.slice(0, -20)),
  };
}
