import { afterEach, beforeEach, expect, test } from "bun:test";
import { spanish, translateSaved } from "../src/i18n";
import { ORIGIN, comment, restoreFetch, rule, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => void (t = await setup()));
afterEach(restoreFetch);
const lang = async (response: Response) => (await response.text()).match(/<html lang="(\w+)"/)?.[1];
const get = (path: string, headers = {}) => t.request(path, { headers });

test("follows the browser, then the person's choice, which is remembered", async () => {
  expect(await lang(await get("/privacy"))).toBe("en");
  expect(await lang(await get("/privacy", { "Accept-Language": "es-EC,es;q=0.9,en;q=0.5" }))).toBe("es");
  expect(await lang(await get("/privacy", { "Accept-Language": "fr" }))).toBe("en");
  const chosen = await get("/privacy?lang=es", { "Accept-Language": "en" });
  const cookie = chosen.headers.getSetCookie().find((value) => value.startsWith("language="))!;
  expect(cookie).toContain("SameSite=Lax");
  expect(await lang(chosen)).toBe("es");
  expect(await lang(await get("/privacy", { "Accept-Language": "en", Cookie: cookie.split(";")[0] }))).toBe("es");
  expect(await lang(await get("/privacy?lang=<script>"))).toBe("en");
});
test("the webhook and the API set no language cookie", async () => {
  expect((await t.deliver(comment("hi"))).headers.getSetCookie()).toEqual([]);
  expect((await t.json("/api/rules")).headers.getSetCookie()).toEqual([]);
});
test("every placeholder survives translation", () => {
  const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [english, translated] of Object.entries(spanish)) expect([english, names(translated)]).toEqual([english, names(english)]);
});
test("no page in Spanish shows English", async () => {
  // Texts that are the same word inside Spanish ones, or that name something on another site.
  const english = Object.entries(spanish).filter(([key, value]) => key !== value && key.length > 4).map(([key]) => key.replace(/\{\w+\}.*/, "").replace("&", "&amp;").replace(/'/g, "&#39;").trim()).filter((key) => key.length > 4);
  const check = async (name: string, response: Response | Promise<Response>) => {
    const html = (await (await response).text()).replace(/<script[^]*?<\/script>/g, "");
    expect([name, html.match(/<html lang="(\w+)"/)?.[1]]).toEqual([name, "es"]);
    const visible = [...html.matchAll(/>([^<]+)</g), ...html.matchAll(/(?:aria-label|placeholder|data-tip|data-fallback)="([^"]+)"/g)].map((match) => match[1].trim());
    expect([name, visible.filter((text) => english.some((key) => text === key || (key.length > 12 && text.includes(key))))]).toEqual([name, []]);
  };
  const es = { "Accept-Language": "es" };
  await check("welcome", get("/welcome", es));
  await check("claim error", t.claim({ code: "wrong" }, es));
  await t.admin("/");
  await check("login", get("/login", es));
  await check("login error", t.form("/login", { email: "a@b.co", password: "wrong password" }, es));
  await check("recover", get("/welcome", es));
  await check("no rules", t.admin("/", { headers: es }));
  await check("nothing yet", t.admin("/activity", { headers: es }));
  await t.json("/api/rules", "POST", rule({ keywords: "*", publicReply: "x", mediaId: "5" }));
  await t.deliver(comment("x", { media: "5" }));
  await t.drain();
  for (const [status, reason] of [["waiting", "Instagram asked to slow down. KeyReply will try again."], ["failed", "It waited too long to be sent."], ["unknown", "KeyReply was interrupted while sending. It may have arrived."]]) {
    t.sqlite.query("INSERT INTO sends (event_id, kind, person_id, status, reason, public_reply, created_at, updated_at) VALUES (?, 'live', 'p', ?, ?, 'failed', ?, 0)").run(status, status, reason, Date.now());
  }
  t.sqlite.exec("INSERT INTO settings VALUES ('connection_error', 'Instagram rejected the access token.')");
  await check("contacts", t.admin("/contacts", { headers: es }));
  await check("contact", t.admin("/contacts/p1", { headers: es }));
  await check("tag error", t.admin("/contacts/p1/tags", { method: "POST", body: new URLSearchParams({ tags: " , " }), headers: es }));
  await check("no match", t.admin("/contacts?tag=none", { headers: es }));
  for (const path of ["/", "/activity", "/rules/1", "/rules/new", "/setup", "/flows/new", "/rules/1?flow"]) await check(path, t.admin(path, { headers: es }));
  await check("rule errors", t.admin("/rules", { method: "POST", body: new URLSearchParams({ keywords: "", buttonTitle: "x" }), headers: es }));
  await check("connect error", t.admin("/setup/connect", { method: "POST", body: new URLSearchParams({ appSecret: "x" }), headers: es }));
  for (const path of ["/privacy", "/terms", "/data-deletion"]) await check(path, get(path, es));
  t.env.ADMIN_PASSWORD = "";
  await check("not ready", get("/", es));
});
test("numbers, dates and saved reasons follow the language", async () => {
  await t.json("/api/rules", "POST", rule());
  t.sqlite.query("INSERT INTO sends (event_id, rule_id, kind, person_id, status, created_at, updated_at) VALUES ('a', 1, 'comment', 'p', 'sent', ?, 0)").run(Date.now());
  const month = new Date().toLocaleDateString("es-419", { month: "short", timeZone: "UTC" });
  const page = await (await t.admin("/activity?lang=es")).text();
  expect(page).toContain("respuesta enviada en los últimos 30 días");
  expect(page).toContain(month);
  expect(translateSaved("es", "Instagram said: Not {allowed} (code 10)")).toBe("Instagram respondió: Not {allowed} (código 10)");
  expect(translateSaved("es", "Something nobody translated")).toBe("Something nobody translated");
});
test("the language links stay on a page that exists, also after an error", async () => {
  const response = await t.admin("/setup/connect", { method: "POST", body: new URLSearchParams({ appSecret: "x" }) });
  expect(await response.text()).toContain('href="/setup?lang=es"');
  expect((await t.admin("/setup?lang=es")).status).toBe(200);
  expect(new URL("/setup?lang=es", ORIGIN).pathname).toBe("/setup");
});
