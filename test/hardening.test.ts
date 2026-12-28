import { afterEach, beforeEach, expect, test } from "bun:test";
import { ACCOUNT, comment, message, restoreFetch, rule, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
  await t.json("/api/rules", "POST", rule());
});
afterEach(restoreFetch);

const badUser = comment("guide", { person: "p7" });
(badUser.entry[0].changes[0].value.from as any).username = { x: 1 };
test.each([
  [null], [5], [{ id: ACCOUNT, changes: {} }], [{ id: ACCOUNT, changes: [null] }], [{ id: ACCOUNT, changes: [{ field: "comments", value: 7 }] }],
  [{ id: ACCOUNT, messaging: [null] }], [{ id: ACCOUNT, messaging: 5 }], [badUser.entry[0]],
])("a malformed entry %j does not block the good one", async (bad) => {
  expect((await t.deliver({ entry: [bad, comment("guide").entry[0]] })).status).toBe(200);
  expect(t.sends().some((send) => send.username === "ana")).toBe(true);
});
test("signed payloads of the wrong shape are accepted and ignored, so Meta stops sending them", async () => {
  for (const payload of [null, 5, [], { entry: 5 }, { entry: {} }]) expect((await t.deliver(payload)).status).toBe(200);
});
test("a delivery of 1,000 comments stays far under D1's queries per request", async () => {
  let queries = 0;
  const prepare = t.env.DB.prepare;
  t.env.DB.prepare = (sql: string) => (queries++, prepare(sql));
  const entry = Array.from({ length: 1000 }, (_, i) => comment("guide", { person: `p${i % 900}` }).entry[0]);
  await t.deliver({ entry });
  expect(queries).toBeLessThan(20);
  expect(t.sends()).toHaveLength(900); // the 100 repeated people get one reply
  expect(t.queue).toHaveLength(900);
});
test("JSON writes from another site are refused", async () => {
  const response = await t.admin("/api/rules", { method: "POST", body: JSON.stringify(rule()), headers: { "Content-Type": "application/json", Origin: "https://evil.test", "Sec-Fetch-Site": "cross-site" } });
  expect(response.status).toBe(403);
});
test("secrets echoed in Instagram errors are hidden", async () => {
  const token = "EAAG" + "x1".repeat(20);
  const secret = "0123456789abcdef0123456789abcdef";
  t.answer = () => ({ error: { code: 100, message: `Bad token ${token} for 555|${secret}` } });
  await t.deliver(message("guide"));
  await t.drain();
  const text = JSON.stringify(t.sends()) + (await (await t.admin("/activity")).text());
  expect(text).toContain("Bad token");
  for (const value of [token, secret]) expect(text).not.toContain(value);
});
test("a database error before sending leaves the reply ready to try again", async () => {
  await t.deliver(message("guide"));
  const prepare = t.env.DB.prepare;
  t.env.DB.prepare = (sql: string) => {
    if (sql.includes("FROM rules")) throw new Error("D1 down");
    return prepare(sql);
  };
  await expect(t.drain()).rejects.toThrow();
  t.env.DB.prepare = prepare;
  expect(t.sends()[0].status).toBe("queued");
});
test("while disconnected, replies wait without using up retries", async () => {
  await t.deliver(message("guide"));
  const saved: any = t.sqlite.query("SELECT value FROM settings WHERE key = 'connection'").get();
  t.sqlite.exec("DELETE FROM settings WHERE key = 'connection'");
  expect(await t.drain()).toEqual([600]);
  t.sqlite.query("INSERT INTO settings VALUES ('connection', ?)").run(saved.value);
  await t.drain();
  expect(t.sends()[0].status).toBe("sent");
});
