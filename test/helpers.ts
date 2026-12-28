import { Database } from "bun:sqlite";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import worker from "../src/index";
import { saveConnection } from "../src/store";

export const ACCOUNT = "ID_3"; // the account in the recorded webhooks
export const SECRET = "0123456789abcdef0123456789abcdef";
export const TOKEN = "EAAtesttoken";
export const OWNER_PASSWORD = "a long owner password";
export const ORIGIN = "https://keyreply.test";
export const webhooks = JSON.parse(readFileSync(new URL("./fixtures/webhooks.json", import.meta.url), "utf8"));

export type Call = { method: string; path: string; query: URLSearchParams; auth: string; body: any };
const realFetch = globalThis.fetch;

export async function setup({ connected = true } = {}) {
  const sqlite = new Database(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;" + ["0001_init", "0002_auth", "0003_flows", "0004_contacts", "0005_clicks"].map((name) => readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), "utf8")).join("\n"));
  const statement = (sql: string, values: any[] = []): any => ({
    bind: (...next: any[]) => statement(sql, next),
    run: async () => ({ meta: { changes: sqlite.query(sql).run(...values).changes } }),
    all: async () => {
      const results = sqlite.query(sql).all(...values);
      return { results, meta: { changes: (sqlite.query("SELECT changes() AS n").get() as any).n } };
    },
    first: async (column?: string) => {
      const row: any = sqlite.query(sql).get(...values);
      return row && column ? row[column] : row;
    },
  });
  const queue: { sendId: number }[] = [];
  let delays: number[] = [];
  const env: any = {
    DB: { prepare: (sql: string) => statement(sql), batch: (all: any[]) => Promise.all(all.map((one) => one.all())), exec: async () => {} },
    API_LIMIT: { limit: async () => ({ success: true }) },
    SEND_QUEUE: {
      send: async (job: any, options?: any) => {
        if (options?.delaySeconds > 86_400) throw new Error("Cloudflare Queues accepts delays of up to 24 hours");
        queue.push(job);
        if (options?.delaySeconds) delays.push(options.delaySeconds);
      },
      sendBatch: async (jobs: any[]) => {
        for (const job of jobs) await env.SEND_QUEUE.send(job.body, job);
      },
    },
    ADMIN_PASSWORD: "correct horse battery",
    ENCRYPTION_KEY: "k".repeat(40),
  };
  const calls: Call[] = [];
  const t = {
    sqlite, env, queue, calls,
    answer: ((call) => (call.path.endsWith("/replies") ? { id: "1" } : { message_id: "m" })) as (call: Call) => any,
    request: (path: string, init: RequestInit = {}) =>
      worker.fetch(new Request(ORIGIN + path, { redirect: "manual", ...init }), env, { waitUntil() {}, passThroughOnException() {} } as any),
    cookie: "",
    // Signed in as the owner; the API uses the admin password instead.
    admin: async (path: string, init: RequestInit = {}) => {
      if (!path.startsWith("/api/") && !t.cookie) t.cookie = cookieOf(await t.claim());
      const who = path.startsWith("/api/") ? { Authorization: "Basic " + btoa(`admin:${env.ADMIN_PASSWORD}`) } : { Cookie: t.cookie };
      return t.request(path, { ...init, headers: { ...(who as any), Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", ...init.headers } });
    },
    form: (path: string, fields: Record<string, string>, headers = {}) =>
      t.request(path, { method: "POST", body: new URLSearchParams(fields), headers: { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", ...headers } }),
    claim: (fields = {}, headers = {}) => t.form("/welcome", { code: env.ADMIN_PASSWORD, email: "me@brand.com", password: OWNER_PASSWORD, ...fields }, headers),
    json: (path: string, method = "GET", body?: unknown) =>
      t.admin(path, { method, body: body ? JSON.stringify(body) : undefined, headers: { "Content-Type": "application/json" } }),
    deliver: (payload: unknown, secret = SECRET) => {
      const body = JSON.stringify(payload);
      return t.request("/webhook", { method: "POST", body, headers: { "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update(body).digest("hex") } });
    },
    // Runs everything in the queue once; returns the delays of whatever was put back.
    drain: async () => {
      delays = [];
      const messages = queue.splice(0).map((body) => ({ body, ack() {}, retry: (o: any) => { delays.push(o.delaySeconds); queue.push(body); } }));
      await worker.queue({ messages } as any, env);
      return delays;
    },
    sends: () => sqlite.query("SELECT * FROM sends ORDER BY id").all() as any[],
  };
  globalThis.fetch = (async (input: any, init: any) => {
    const url = new URL(String(input));
    const call = { method: init.method, path: url.pathname.replace("/v27.0", ""), query: url.searchParams, auth: init.headers.Authorization, body: init.body && JSON.parse(init.body) };
    calls.push(call);
    const reply = t.answer(call);
    return reply instanceof Response ? reply : Response.json(reply, { status: reply.error ? 400 : 200 });
  }) as any;
  if (connected) sqlite.exec("INSERT INTO settings VALUES ('taps', 'on')");
  if (connected) await saveConnection(env, { appId: "1", accountId: ACCOUNT, username: "mybrand", contactEmail: "a@b.co", appSecret: SECRET, token: TOKEN });
  return t;
}
export const cookieOf = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
export const restoreFetch = () => void (globalThis.fetch = realFetch);

export const comment = (text: string, { person = "p1", id = crypto.randomUUID(), media = "10", field = "comments", extra = {} } = {}) => ({
  object: "instagram",
  entry: [{ id: ACCOUNT, changes: [{ field, value: { id, text, from: { id: person, username: "ana" }, media: { id: media, ...extra } } }] }],
});
export const message = (text: string, person = "p1", extra = {}) => ({
  object: "instagram",
  entry: [{ id: ACCOUNT, messaging: [{ sender: { id: person }, recipient: { id: ACCOUNT }, timestamp: Date.now(), message: { mid: crypto.randomUUID(), text, ...extra } }] }],
});
export const tap = (sendId: number, exit: string, person = "p1") => ({
  object: "instagram",
  entry: [{ id: ACCOUNT, messaging: [{ sender: { id: person }, recipient: { id: ACCOUNT }, postback: { mid: crypto.randomUUID(), title: "x", payload: `f:${sendId}:${exit}` } }] }],
});
export const rule = (extra = {}) => ({ triggers: ["comment", "message", "story"], keywords: "guide", message: "Here it is", ...extra });
