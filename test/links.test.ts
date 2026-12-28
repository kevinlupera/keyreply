import { afterEach, beforeEach, expect, test } from "bun:test";
import { ruleNumbers } from "../src/stats";
import { ORIGIN, comment, message, restoreFetch, rule, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => void (t = await setup()));
afterEach(restoreFetch);
const URL_WITH_QUERY = "https://shop.test/guide?a=1&b=two words";
const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Instagram 400.0.0";
const count = (on: boolean) => t.admin("/setup/links", { method: "POST", body: new URLSearchParams({ on: on ? "yes" : "" }) });
const linkRule = () => t.json("/api/rules", "POST", rule({ buttonTitle: "Open", buttonUrl: URL_WITH_QUERY }));
const sentUrl = () => t.calls.filter((call) => call.path.endsWith("/messages")).at(-1)!.body.message.attachment.payload.buttons[0].url as string;
const open = (url: string, agent = PHONE, method = "GET") => t.request(url.replace(ORIGIN, ""), { method, headers: { "User-Agent": agent } });
async function sendOne(person = "p1") {
  await t.deliver(message("guide", person));
  await t.drain();
  return sentUrl();
}

test("links go out untouched until the owner turns counting on, and again once it is off", async () => {
  await linkRule();
  expect(await sendOne("a")).toBe(URL_WITH_QUERY);
  expect((await count(true)).status).toBe(303);
  expect(await (await t.admin("/setup")).text()).toContain("Stop counting");
  expect(await sendOne("b")).toStartWith(`${ORIGIN}/l/`);
  await count(false);
  expect(await sendOne("c")).toBe(URL_WITH_QUERY);
  // Only the person who got a counted link is in the share.
  expect(await ruleNumbers(t.env, 1)).toMatchObject({ people: 3, linked: 1, clicked: 0 });
});
test("opening the link counts the person once and lands on the real address", async () => {
  await linkRule();
  await count(true);
  const link = await sendOne();
  for (let i = 0; i < 2; i++) {
    const response = await open(link);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(new URL(URL_WITH_QUERY).href);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
  }
  expect(await ruleNumbers(t.env, 1)).toMatchObject({ linked: 1, clicked: 1 });
  expect(await (await t.admin("/rules/1")).text()).toContain("<dt>Opened a link</dt><dd>1 (100%)</dd>");
});
test("Instagram's own preview is sent on but not counted", async () => {
  await linkRule();
  await count(true);
  const link = await sendOne();
  expect((await open(link, "facebookexternalhit/1.1")).status).toBe(302);
  expect((await open(link, PHONE, "HEAD")).status).toBe(302);
  expect((await ruleNumbers(t.env, 1)).clicked).toBe(0);
  await open(link, "Mozilla/5.0 (Linux; Android 14; CUBOT KINGKONG) Instagram 400.0.0");
  expect((await ruleNumbers(t.env, 1)).clicked).toBe(1);
});
test("a changed link goes nowhere", async () => {
  await linkRule();
  await count(true);
  const link = new URL(await sendOne());
  link.searchParams.set("u", "https://evil.test/");
  expect((await open(link.href)).status).toBe(404);
  const other = new URL(sentUrl());
  other.pathname = other.pathname.replace("/l/1/", "/l/2/");
  expect((await open(other.href)).status).toBe(404);
  expect((await open("/l/1/x")).status).toBe(404);
  t.env.ENCRYPTION_KEY = undefined;
  expect((await open(sentUrl())).status).toBe(404);
});
test("the link outlives the 30 days of activity, and a database problem does not stop it", async () => {
  await linkRule();
  await count(true);
  const link = await sendOne();
  t.sqlite.exec("DELETE FROM sends");
  expect((await open(link)).status).toBe(302);
  t.sqlite.exec("DROP TABLE sends");
  expect((await open(link)).status).toBe(302);
});
test("only the owner can turn counting on", async () => {
  const response = await t.form("/setup/links", { on: "yes" });
  expect(response.headers.get("location")).toStartWith("/login");
  await linkRule();
  await t.deliver(comment("guide"));
  await t.drain();
  expect(sentUrl()).toBe(URL_WITH_QUERY);
});
test("in a flow, each message counts its own link", async () => {
  await count(true);
  const say = (url: string) => ({ type: "message", text: "Hi", buttons: [{ id: "go", label: "Open", url }], x: 0, y: 0 });
  const flow = { start: { x: 0, y: 0 }, nodes: { one: say("https://a.test/"), two: say("https://b.test/") }, wires: { "start:next": "one", "one:next": "two" } };
  await t.json("/api/rules", "POST", rule({ flow }));
  await sendOne();
  await t.drain();
  expect((await open(sentUrl())).headers.get("location")).toBe("https://b.test/");
  const html = await (await t.admin("/rules/1")).text();
  const { counts } = JSON.parse(html.match(/id="flow-data">(.*?)<\/script>/s)![1]);
  expect(counts).toMatchObject({ "one#linked": 1, "two#linked": 1, "two#clicked": 1 });
  expect(counts).not.toHaveProperty("one#clicked");
});
test("a link that cannot be counted goes out as written, and an odd one never stops the queue", async () => {
  await count(true);
  const flow = (url: string) => ({ start: { x: 0, y: 0 }, nodes: { one: { type: "message", text: "Hi", buttons: [{ id: "go", label: "Open", url }], x: 0, y: 0 } }, wires: { "start:next": "one" } });
  await t.json("/api/rules", "POST", rule({ flow: flow("https://a.test:99999/") }));
  expect(await sendOne("a")).toBe("https://a.test:99999/");
  expect((await ruleNumbers(t.env, 1)).linked).toBe(0);
  await t.json("/api/rules/1", "PATCH", { flow: flow("https://a.test/\ud800") });
  expect((await open(await sendOne("b"))).status).toBe(302);
});
test("a message that waited and went out after counting stopped is not in the share", async () => {
  await linkRule();
  await count(true);
  const answer = t.answer;
  t.answer = () => ({ error: { code: 4, message: "slow down" } });
  await t.deliver(message("guide"));
  await t.drain();
  expect(t.sends()[0].status).toBe("waiting");
  t.answer = answer;
  await count(false);
  t.sqlite.exec("DELETE FROM settings WHERE key = 'hold'");
  await t.drain();
  expect(sentUrl()).toBe(URL_WITH_QUERY);
  expect(await ruleNumbers(t.env, 1)).toMatchObject({ sent: 1, linked: 0 });
});
test("if a link cannot be counted the message still goes out, with the link as written", async () => {
  await linkRule();
  await count(true);
  t.sqlite.exec("ALTER TABLE sends DROP COLUMN clicked_at"); // as in the seconds before a migration
  expect(await sendOne()).toBe(URL_WITH_QUERY);
  expect(t.sends()[0].status).toBe("sent");
});
