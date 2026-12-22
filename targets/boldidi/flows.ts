import { expectStatus, type Client, type Flow, type FlowContext } from "../../src/drive/client.ts";
import { visitRecord } from "./stub.ts";

const CENTRE = "Dye Centre";
const WORKER = "Test Worker";
/** Fixed values for accounts and attempts that are not the dyed ones. */
const OTHER_PIN = "2580";
const SUPERVISOR_PHONE = "7000000001";

interface Account {
  name: string;
  phone: string;
  pin: string;
  role?: "worker" | "supervisor";
  invite_code?: string;
}

async function signUp(client: Client, language: string, account: Account) {
  const json = { role: "worker", invite_code: "", centre: CENTRE, lang: language, ...account };
  const answer = await client("signup", "/api/signup", { method: "POST", json });
  expectStatus(answer, "signup");
}

async function worker({ visitor, language, dye }: FlowContext): Promise<Client> {
  const client = visitor();
  await signUp(client, language, { name: WORKER, phone: dye.phone, pin: dye.pin });
  return client;
}

function voiceNote(clip: Uint8Array, extra: Record<string, string> = {}): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(extra)) form.set(name, value);
  form.set("file", new Blob([new Uint8Array(clip)], { type: "audio/wav" }), "voice.wav");
  return form;
}

interface Draft {
  path: string;
  record: object;
}

/** Records a visit. A failing case may get no draft back, and then the flow is over. */
async function record(context: FlowContext, client: Client): Promise<Draft | undefined> {
  const form = voiceNote(context.dye.clip);
  const answer = await client("visit", "/api/visits", { method: "POST", form });
  const { id, record: fields } = answer.body;
  if (answer.status === 200 && typeof id === "string" && typeof fields === "object" && fields) {
    context.saved();
    return { path: `/api/visits/${id}`, record: fields };
  }
  if (!context.failing) throw new Error(`visit answered ${answer.status} with no record`);
  return undefined;
}

async function confirm(client: Client, draft: Draft) {
  const request = { method: "POST" as const, json: { record: draft.record } };
  expectStatus(await client("confirm", `${draft.path}/confirm`, request), "confirm");
}

/** A worker records a visit while the case's failure is on. */
async function failingVisit(context: FlowContext) {
  const client = await worker(context);
  context.arm();
  const draft = await record(context, client);
  return { client, draft };
}

async function confirmedVisit(context: FlowContext, client: Client) {
  const draft = await record(context, client);
  if (draft) await confirm(client, draft);
}

export const flows: Record<string, Flow> = {
  // The worker's own name is dyed here, so the account's details are all searched.
  async signup({ visitor, language, dye }) {
    await signUp(visitor(), language, { name: dye.mother, phone: dye.phone, pin: dye.pin });
  },

  // The dyed PIN is the one typed wrongly.
  async login_wrong_pin({ visitor, language, dye }) {
    const pin = dye.pin === OTHER_PIN ? "2581" : OTHER_PIN;
    await signUp(visitor(), language, { name: WORKER, phone: dye.phone, pin });
    const json = { phone: dye.phone, pin: dye.pin };
    const answer = await visitor()("login", "/api/login", { method: "POST", json });
    expectStatus(answer, "login", 401);
  },

  async visit_confirm(context) {
    const { client, draft } = await failingVisit(context);
    if (draft) await confirm(client, draft);
  },

  async visit_discard(context) {
    const { client, draft } = await failingVisit(context);
    if (!draft) return;
    expectStatus(await client("discard", draft.path, { method: "DELETE" }), "discard");
  },

  async visit_draft(context) {
    await failingVisit(context);
  },

  // The failure starts after the first recording, when she speaks one field again.
  async visit_field(context) {
    const client = await worker(context);
    const draft = await record(context, client);
    if (!draft) return;
    context.arm();
    const form = voiceNote(context.dye.clip, { field: "child_name" });
    const answer = await client("field", `${draft.path}/field`, { method: "POST", form });
    if (!context.failing) expectStatus(answer, "field");
  },

  async visit_correct(context) {
    const { client, draft } = await failingVisit(context);
    if (!draft) return;
    await confirm(client, draft);
    const json = { record: { ...visitRecord(context.dye), weight_kg: 8.7 } };
    expectStatus(await client("correct", draft.path, { method: "PATCH", json }), "correct");
  },

  async export_register(context) {
    const client = await worker(context);
    await confirmedVisit(context, client);
    expectStatus(await client("export", "/api/export.csv"), "export");
    expectStatus(await client("register", "/register"), "register");
  },

  async supervisor_team(context) {
    await confirmedVisit(context, await worker(context));
    const supervisor = context.visitor();
    await signUp(supervisor, context.language, {
      name: "Test Supervisor",
      phone: SUPERVISOR_PHONE,
      pin: OTHER_PIN,
      role: "supervisor",
      invite_code: "dye-code",
    });
    expectStatus(await supervisor("team", "/api/team"), "team");
  },
};
