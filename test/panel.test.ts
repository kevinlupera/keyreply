import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ACCOUNT, ORIGIN, SECRET, TOKEN, comment, restoreFetch, rule, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => void (t = await setup()));
afterEach(restoreFetch);
const form = (fields: Record<string, string>) => ({ method: "POST", body: new URLSearchParams(fields) });

describe("access", () => {
  test("the panel and the API need the password", async () => {
    for (const path of ["/", "/setup", "/activity", "/rules/new"]) expect((await t.request(path)).headers.get("location")).toStartWith("/login");
    for (const path of ["/api/rules", "/api/status"]) expect((await t.request(path)).status).toBe(401);
    expect((await t.request("/api/rules", { headers: { Authorization: "Basic " + btoa("admin:wrong") } })).status).toBe(401);
    expect((await t.admin("/")).status).toBe(200);
  });
  test("weak or missing secrets close the panel instead of opening it", async () => {
    for (const [key, value] of [["ADMIN_PASSWORD", ""], ["ADMIN_PASSWORD", "short"], ["ENCRYPTION_KEY", undefined]]) {
      const before = t.env[key!];
      t.env[key!] = value;
      expect((await t.admin("/")).status).toBe(503);
      t.env[key!] = before;
    }
  });
  test("another site cannot submit forms with the saved password", async () => {
    const response = await t.admin("/rules", { ...form(rule() as any), headers: { Origin: "https://evil.test", "Sec-Fetch-Site": "cross-site" } });
    expect(response.status).toBe(403);
    expect(await (await t.json("/api/rules")).json()).toEqual([]);
  });
  test("webhook: only signed events and only the right verify token", async () => {
    expect((await t.deliver(comment("guide"), "f".repeat(32))).status).toBe(401);
    expect((await t.request("/webhook", { method: "POST", body: "{}" })).status).toBe(401);
    expect((await t.request("/webhook?hub.mode=subscribe&hub.verify_token=no&hub.challenge=1")).status).toBe(403);
  });
  test("the pages Meta checks are public", async () => {
    for (const path of ["/privacy", "/terms", "/data-deletion"]) {
      const response = await t.request(path);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("a@b.co");
    }
  });
});

describe("connecting", () => {
  const fields = { appSecret: SECRET, token: TOKEN, contactEmail: "me@brand.com" };
  const meta = (extra: Record<string, any> = {}) => (call: any) => ({
    "/app": { id: "555" },
    "/debug_token": { data: { is_valid: true, scopes: ["instagram_basic", "instagram_manage_messages", "instagram_manage_comments"] } },
    "/me/assigned_instagram_accounts": { data: [{ id: ACCOUNT, username: "mybrand" }] },
    ...extra,
  })[call.path as string] ?? { success: true };

  test("two pasted values are enough: checks the token, sets the webhook, subscribes the account", async () => {
    t = await setup({ connected: false });
    expect((await t.admin("/")).headers.get("location")).toBe("/setup");
    t.answer = meta();
    expect((await t.admin("/setup/connect", form(fields))).status).toBe(303);
    const webhook = t.calls.find((call) => call.path === "/555/subscriptions")!;
    expect(webhook.auth).toBe(`Bearer 555|${SECRET}`);
    expect(webhook.body.callback_url).toBe(`${ORIGIN}/webhook`);
    const check = `/webhook?hub.mode=subscribe&hub.verify_token=${webhook.body.verify_token}&hub.challenge=77`;
    expect(await (await t.request(check)).text()).toBe("77");
    expect(t.calls.some((call) => call.path === `/${ACCOUNT}/subscribed_apps`)).toBe(true);
    expect(await (await t.admin("/setup")).text()).toContain("Connected as @mybrand");
  });
  test("secrets are encrypted at rest and never shown again", async () => {
    const stored = JSON.stringify(t.sqlite.query("SELECT * FROM settings").all());
    const pages = await Promise.all(["/", "/setup", "/api/status"].map(async (path) => (await t.admin(path)).text()));
    t.answer = meta({ "/app": { error: {} } });
    pages.push(await (await t.admin("/setup/connect", form(fields))).text());
    for (const text of [stored, ...pages]) for (const secret of [SECRET, TOKEN]) expect(text).not.toContain(secret);
  });
  test.each([
    ["swapped values", {}, { appSecret: TOKEN }, "32 letters and numbers"],
    ["a rejected token", { "/app": { error: { code: 190 } } }, {}, "rejected the token"],
    ["values from two apps", { "/debug_token": { error: { code: 1 } } }, {}, "same app"],
    ["missing permissions", { "/debug_token": { data: { is_valid: true, scopes: ["instagram_basic"] } } }, {}, "instagram_manage_messages"],
    ["no account", { "/me/assigned_instagram_accounts": { data: [] } }, {}, "business_management"],
    ["an unreachable webhook", { "/555/subscriptions": { error: { message: "callback" } } }, {}, "could not reach"],
  ])("explains %s", async (_, answers, change, words) => {
    t = await setup({ connected: false });
    t.answer = meta(answers);
    const response = await t.admin("/setup/connect", form({ ...fields, ...change }));
    expect(response.status).toBe(422);
    expect(await response.text()).toContain(words);
    expect(t.sqlite.query("SELECT 1 FROM settings WHERE key = 'connection'").get()).toBeNull();
  });
  test("a changed encryption key asks to connect again", async () => {
    t.env.ENCRYPTION_KEY = "z".repeat(40);
    expect((await t.admin("/")).headers.get("location")).toBe("/setup");
    expect((await t.deliver(comment("guide"))).status).toBe(503);
  });
  test("erasing needs the box ticked and leaves nothing", async () => {
    await t.json("/api/rules", "POST", rule());
    expect((await t.admin("/setup/erase", form({}))).status).toBe(422);
    expect((await t.admin("/setup/erase", form({ confirm: "yes" }))).status).toBe(303);
    expect(t.sqlite.query("SELECT 1 FROM rules").all()).toEqual([]);
    expect(t.calls.at(-1)).toMatchObject({ method: "DELETE", path: `/${ACCOUNT}/subscribed_apps` });
  });
});

describe("rules", () => {
  test("form: create, see it, edit, turn off, delete", async () => {
    const body = new URLSearchParams({ keywords: "Guide, info", message: "Here <b>you</b> go", publicReply: "Sent" });
    for (const trigger of ["comment", "story"]) body.append("triggers", trigger);
    expect((await t.admin("/rules", { method: "POST", body })).status).toBe(303);
    const [saved]: any = await (await t.json("/api/rules")).json();
    expect(saved).toMatchObject({ enabled: true, triggers: ["comment", "story"], keywords: ["Guide", "info"], publicReply: "Sent" });
    const page = await (await t.admin("/")).text();
    expect(page).toStartWith("<!doctype html>");
    expect(page).toContain("Guide, info");
    expect(page).toContain("Here &lt;b&gt;you&lt;/b&gt; go");
    await t.admin(`/rules/${saved.id}/toggle`, { method: "POST" });
    await t.admin(`/rules/${saved.id}`, form({ keywords: "new", triggers: "message", message: "Changed" }));
    // Editing keeps it off, and drops what only applies to comments.
    expect((await (await t.json("/api/rules")).json() as any)[0]).toMatchObject({ enabled: false, keywords: ["new"], publicReply: null });
    await t.admin(`/rules/${saved.id}/delete`, { method: "POST" });
    expect(await (await t.json("/api/rules")).json()).toEqual([]);
  });
  test("a mistake keeps what was typed and points at the field", async () => {
    const response = await t.admin("/rules", form({ keywords: "guide", triggers: "comment", message: "My long text", buttonTitle: "Open", buttonUrl: "http://x.com" }));
    expect(response.status).toBe(422);
    const page = await response.text();
    expect(page).toContain("My long text");
    expect(page).toContain("Use a full link that starts with https://");
  });
  test.each([
    [{ keywords: "" }, "keywords"], [{ keywords: "!!!" }, "keywords"], [{ triggers: [] }, "triggers"], [{ triggers: ["comment", "email"] }, "triggers"],
    [{ message: "" }, "message"], [{ message: "x".repeat(641) }, "message"], [{ buttonTitle: "Open" }, "buttonUrl"],
    [{ buttonTitle: "Open", buttonUrl: "javascript:alert(1)" }, "buttonUrl"], [{ mediaId: "10/../me" }, "mediaId"],
  ])("API refuses %o", async (extra, field) => {
    const response = await t.json("/api/rules", "POST", rule(extra));
    expect(response.status).toBe(422);
    expect(Object.keys((await response.json() as any).errors)).toEqual([field]);
  });
  test("API: partial update, unknown rule, broken JSON", async () => {
    const { id }: any = await (await t.json("/api/rules", "POST", rule())).json();
    expect(await (await t.json(`/api/rules/${id}`, "PATCH", { enabled: false })).json()).toMatchObject({ enabled: false, keywords: ["guide"] });
    expect((await t.json("/api/rules/999", "PATCH", {})).status).toBe(404);
    expect((await t.json("/api/rules/999", "DELETE")).status).toBe(404);
    expect((await t.admin("/api/rules", { method: "POST", body: "{", headers: { "Content-Type": "application/json" } })).status).toBe(422);
  });
  test("activity shows results without what people wrote", async () => {
    await t.json("/api/rules", "POST", rule());
    await t.deliver(comment("guide my phone is 555"));
    await t.drain();
    const page = await (await t.admin("/activity")).text();
    expect(page).toContain("@ana");
    expect(page).not.toContain("my phone");
    expect(JSON.stringify(t.sends())).not.toContain("my phone");
  });
});
