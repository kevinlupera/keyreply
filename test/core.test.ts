import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { matchRule, parseRule, type Rule } from "../src/rules";
import worker from "../src/index";
import { ACCOUNT, TOKEN, comment, message, restoreFetch, rule, setup, webhooks } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => void (t = await setup()));
afterEach(restoreFetch);
const add = async (extra = {}) => (await (await t.json("/api/rules", "POST", rule(extra))).json() as any).id;

describe("matching", () => {
  const make = (id: number, keywords: string, extra = {}): Rule => ({ id, ...parseRule(rule({ keywords, ...extra })).rule });
  const hit = (rules: Rule[], text: string, extra = {}) => matchRule(rules, { kind: "comment", text, mediaIds: ["10"], ...extra })?.rule.id ?? null;

  test.each([
    ["guide", "GUIDE please!", 1], ["guide", "guides", null], ["información", "quiero INFORMACION", 1], ["precio", "¿precio?", 1],
    ["free guide", "a free   guide", 1], ["c++", "I love c++!", 1], ["🔥", "🔥🔥", 1], ["guide", "ｇｕｉｄｅ", 1], ["कम", "कमल", null], ["*", "anything", 1],
  ])("%s against %s", (keyword, text, expected) => expect(hit([make(1, keyword)], text)).toBe(expected));

  test("one post beats any post, a keyword beats *, then the oldest rule wins", () => {
    expect(hit([make(1, "guide"), make(2, "guide", { mediaId: "10" })], "guide")).toBe(2);
    expect(hit([make(1, "*"), make(2, "guide")], "guide")).toBe(2);
    expect(hit([make(5, "guide"), make(3, "guide")], "guide")).toBe(3);
    expect(hit([make(1, "guide", { mediaId: "99" })], "guide")).toBeNull();
    expect(hit([make(1, "guide", { mediaId: "99" })], "guide", { mediaIds: ["10", "99"] })).toBe(1);
  });
  test("only where the rule listens, and only when it is on", () => {
    expect(hit([make(1, "guide", { triggers: ["message"] })], "guide")).toBeNull();
    expect(hit([make(1, "guide", { triggers: ["comment"] })], "guide", { kind: "live" })).toBe(1);
    expect(hit([make(1, "guide", { enabled: false })], "guide")).toBeNull();
  });
});

describe("recorded Instagram webhooks", () => {
  test("comment, message and story reply are answered; our own echoes are not", async () => {
    await add({ keywords: "spike7", publicReply: "Check your DMs" });
    for (const name of ["comment", "message", "storyReply", "echo", "ownPublicReply"]) {
      t.sqlite.exec("UPDATE sends SET created_at = created_at - 200000000"); // step past the per-person pause
      expect((await t.deliver(webhooks[name])).status).toBe(200);
    }
    expect(t.sends().map((send) => send.kind)).toEqual(["comment", "message", "story"]);
  });
});

describe("delivery", () => {
  test("comment: private message with a button, then the public reply", async () => {
    await add({ buttonTitle: "Open", buttonUrl: "https://example.com/guide", publicReply: "Check your DMs" });
    await t.deliver(comment("guide", { id: "c1" }));
    await t.drain();
    expect(t.calls.map((call) => call.path)).toEqual([`/${ACCOUNT}/messages`, "/c1/replies"]);
    expect(t.calls[0].body.recipient).toEqual({ comment_id: "c1" });
    expect(t.calls[0].body.message.attachment.payload.buttons).toEqual([{ type: "web_url", url: "https://example.com/guide", title: "Open" }]);
    expect(t.calls[0].auth).toBe(`Bearer ${TOKEN}`);
    expect(t.sends()[0]).toMatchObject({ status: "sent", public_reply: "sent", username: "ana" });
  });
  test("plain message without a button, sent to the person", async () => {
    await add();
    await t.deliver(message("guide", "p9"));
    await t.drain();
    expect(t.calls[0].body).toEqual({ recipient: { id: "p9" }, message: { text: "Here it is" } });
  });
  test("a redelivered event and a duplicated job send once", async () => {
    await add();
    const event = comment("guide");
    await t.deliver(event);
    await t.deliver(event); // still queued, so it is queued again: harmless
    expect(t.queue).toHaveLength(2);
    await t.drain();
    await t.deliver(event);
    await t.drain();
    expect(t.calls).toHaveLength(1);
  });
  test("comments: once a day per person and rule, until the history is reset", async () => {
    const id = await add();
    await t.deliver(comment("guide"));
    await t.deliver(comment("guide"));
    await t.deliver(comment("guide", { person: "p2" }));
    expect(t.sends()).toHaveLength(2);
    t.sqlite.exec("UPDATE sends SET created_at = created_at - 1000");
    await t.admin(`/rules/${id}/reset`, { method: "POST" });
    await t.deliver(comment("guide"));
    expect(t.sends()).toHaveLength(3);
  });
  test("messages: answered again after a minute, but * waits a day", async () => {
    await add();
    await add({ keywords: "*", triggers: ["message"] });
    const later = () => t.sqlite.exec("UPDATE sends SET created_at = created_at - 61000");
    for (const text of ["guide", "guide"]) await t.deliver(message(text));
    expect(t.sends()).toHaveLength(1);
    later();
    await t.deliver(message("guide"));
    expect(t.sends()).toHaveLength(2);
    await t.deliver(message("hello"));
    later();
    await t.deliver(message("hello again"));
    expect(t.sends()).toHaveLength(3);
  });
  test("an unconfirmed send is never repeated and promises nothing in public", async () => {
    await add({ publicReply: "Check your DMs" });
    for (const reply of [{ error: { code: 1 } }, new Response("oops", { status: 502 })]) {
      t.answer = () => reply;
      await t.deliver(comment("guide", { person: crypto.randomUUID() }));
      expect(await t.drain()).toEqual([]);
    }
    expect(t.sends().map((send) => send.status)).toEqual(["unknown", "unknown"]);
    expect(t.calls.some((call) => call.path.endsWith("/replies"))).toBe(false);
  });
  test.each([[{ code: 4 }], [{ code: 613 }], [{ code: 100, error_subcode: 2534001 }]])("limit %o: everyone waits, nobody is lost, then all go out", async (error) => {
    await add();
    for (const person of ["a", "b", "c"]) await t.deliver(comment("guide", { person }));
    t.answer = () => ({ error });
    expect(await t.drain()).toEqual([300, 300, 300]);
    expect(t.calls).toHaveLength(1); // the other two did not even try
    const hold = () => JSON.parse((t.sqlite.query("SELECT value FROM settings WHERE key = 'hold'").get() as any)?.value ?? "null");
    const expire = () => t.sqlite.query("UPDATE settings SET value = ? WHERE key = 'hold'").run(JSON.stringify({ ...hold(), until: 0 }));
    expire();
    expect((await t.drain())[0]).toBe(600); // still limited: wait longer
    expire();
    t.answer = () => ({ message_id: "m" });
    await t.drain();
    expect(t.sends().map((send) => send.status)).toEqual(["sent", "sent", "sent"]);
    expect(hold()).toBeNull();
  });
  test("a rejected token asks to reconnect; a refused message says why", async () => {
    await add();
    t.answer = () => ({ error: { code: 190, message: "x" } });
    await t.deliver(comment("guide"));
    await t.drain();
    expect(await (await t.admin("/")).text()).toContain("Instagram rejected the access token");
    t.answer = () => ({ error: { code: 551, message: "This person isn't available" } });
    await t.deliver(comment("guide", { person: "p2" }));
    await t.drain();
    expect(t.sends()[1].reason).toContain("This person isn't available");
  });
  test("turning a rule off stops what is still waiting", async () => {
    const id = await add();
    await t.deliver(comment("guide"));
    await t.admin(`/rules/${id}/toggle`, { method: "POST" });
    await t.drain();
    expect(t.calls).toHaveLength(0);
    expect(t.sends()[0].status).toBe("failed");
  });
  test("live comments get the message but no public reply", async () => {
    await add({ publicReply: "Check your DMs" });
    await t.deliver(comment("guide", { field: "live_comments" }));
    await t.drain();
    expect(t.calls).toHaveLength(1);
  });
  test("if the queue is down Meta is asked to deliver again, and then it works", async () => {
    await add();
    const event = comment("guide");
    const send = t.env.SEND_QUEUE.send;
    t.env.SEND_QUEUE.send = async () => { throw new Error("queue down"); };
    expect((await t.deliver(event)).status).toBe(500);
    t.env.SEND_QUEUE.send = send;
    expect((await t.deliver(event)).status).toBe(200);
    await t.drain();
    expect(t.sends()[0].status).toBe("sent");
  });
  test("the hourly job closes interrupted sends and forgets old activity", async () => {
    await add();
    for (const person of ["a", "b"]) await t.deliver(comment("guide", { person }));
    t.sqlite.exec("UPDATE sends SET status = 'sending', updated_at = 0 WHERE person_id = 'a'; UPDATE sends SET created_at = 0 WHERE person_id = 'b'");
    await worker.scheduled({} as any, t.env);
    expect(t.sends().map((send) => [send.person_id, send.status])).toEqual([["a", "unknown"]]);
  });
});

describe("hourly connection check", () => {
  const rejected = () => ({ error: { code: 190, message: "Invalid OAuth access token" } });
  const hourly = () => worker.scheduled({} as any, t.env);
  const panel = async () => (await t.admin("/")).text();

  test("warns about a rejected token before any reply fails, with the step to reconnect", async () => {
    t.answer = rejected;
    await hourly();
    expect(t.calls).toMatchObject([{ method: "GET", path: `/${ACCOUNT}`, auth: `Bearer ${TOKEN}` }]);
    const page = await panel();
    expect(page).toContain("Instagram rejected the access token");
    expect(page).toContain("Generate a new token in your Meta app (step 5)");
    expect(page).toContain('href="/setup#connect"');
    expect(await (await t.admin("/setup")).text()).toContain('<details open=""');
    expect((await (await t.json("/api/status")).json() as any).problem).toBe("Instagram rejected the access token.");
  });
  const unclear: [string, () => unknown][] = [
    ["no network", () => { throw new Error("offline"); }],
    ["a server error", () => new Response("Bad gateway", { status: 502 })],
    ["a server error that names the token", () => Response.json(rejected(), { status: 500 })],
    ["an error marked as temporary", () => ({ error: { code: 190, is_transient: true } })],
    ["an unknown error", () => ({ error: { code: 2 } })],
    ["a rate limit", () => ({ error: { code: 4 } })],
  ];
  test.each(unclear)("%s neither raises nor clears the warning", async (_, answer) => {
    t.answer = answer;
    await hourly();
    expect(await panel()).not.toContain("rejected the access token");
    t.answer = rejected;
    await hourly();
    t.answer = answer;
    await hourly();
    expect(await panel()).toContain("rejected the access token");
  });
  test("the warning goes away once Instagram accepts the token again", async () => {
    t.answer = rejected;
    await hourly();
    t.answer = () => ({ id: ACCOUNT });
    await hourly();
    expect(await panel()).not.toContain("rejected the access token");
  });
  test("does not call Instagram before it is connected", async () => {
    t = await setup({ connected: false });
    await hourly();
    expect(t.calls).toEqual([]);
  });
});
