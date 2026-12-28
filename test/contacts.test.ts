import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { toCsv } from "../src/contacts";
import worker from "../src/index";
import { comment, message, restoreFetch, rule, setup, tap } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => void (t = await setup()));
afterEach(restoreFetch);

const form = (fields: Record<string, string>) => ({ method: "POST", body: new URLSearchParams(fields) });
const contacts = () => t.sqlite.query("SELECT * FROM contacts ORDER BY person_id").all() as any[];
const tags = () => (t.sqlite.query("SELECT person_id || ':' || tag AS tag FROM contact_tags ORDER BY 1").all() as any[]).map((row) => row.tag);
const rows = async (query = "") => (await (await t.admin(`/contacts.csv${query}`)).text()).trim().split("\r\n").slice(1);
const addRule = (extra = {}) => t.json("/api/rules", "POST", rule(extra));
// One person per delivery.
async function write(person: string, event = comment("guide", { person })) {
  await t.deliver(event);
  await t.drain();
}

describe("saving", () => {
  test("only people who write a keyword, once each, without their words", async () => {
    await addRule();
    await write("p1", comment("guide my phone is 555", { person: "p1" }));
    await write("p2", comment("hello", { person: "p2" }));
    expect(contacts()).toMatchObject([{ person_id: "p1", username: "ana" }]);
    expect(JSON.stringify(contacts())).not.toContain("555");
  });
  test("writing again moves the last time and keeps the name, also while the rule pauses", async () => {
    await addRule();
    await write("p1");
    t.sqlite.exec("UPDATE contacts SET first_seen_at = 1, last_seen_at = 1");
    await write("p1", message("guide", "p1")); // a message has no username
    await write("p1");
    expect(contacts()).toHaveLength(1);
    expect(contacts()[0]).toMatchObject({ username: "ana", first_seen_at: 1 });
    expect(contacts()[0].last_seen_at).toBeGreaterThan(1);
  });
  test("tapping a button counts as activity", async () => {
    await addRule({ flow: { start: {}, nodes: { a: { type: "message", text: "Pick", buttons: [{ id: "b", label: "Yes" }] }, c: { type: "message", text: "Ok", buttons: [] } }, wires: { "start:next": "a", "a:b": "c" } } });
    await write("p1");
    t.sqlite.exec("UPDATE contacts SET last_seen_at = 1");
    await t.deliver(tap(t.sends()[0].id, "b"));
    expect(contacts()[0].last_seen_at).toBeGreaterThan(1);
  });
  test("a contact stays 12 months after their last time, with their tags", async () => {
    await addRule();
    for (const person of ["p1", "p2"]) await write(person);
    for (const person of ["p1", "p2"]) await t.admin(`/contacts/${person}/tags`, form({ tags: "vip" }));
    const day = 24 * 60 * 60_000;
    t.sqlite.query("UPDATE contacts SET last_seen_at = ? WHERE person_id = 'p1'").run(Date.now() - 366 * day);
    t.sqlite.query("UPDATE contacts SET last_seen_at = ? WHERE person_id = 'p2'").run(Date.now() - 364 * day);
    await worker.scheduled({} as any, t.env);
    expect(contacts().map((contact) => contact.person_id)).toEqual(["p2"]);
    expect(tags()).toEqual(["p2:vip"]);
  });
  test("the migration starts the list from the activity that was already there", () => {
    const db = new Database(":memory:");
    const migrate = (name: string) => db.exec(readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), "utf8"));
    for (const name of ["0001_init", "0002_auth", "0003_flows"]) migrate(name);
    const insert = db.query("INSERT INTO sends (event_id, kind, person_id, username, created_at, updated_at) VALUES (?, 'comment', ?, ?, ?, ?)");
    insert.run("1", "p1", null, 10, 10);
    insert.run("2", "p1", "ana", 20, 20);
    insert.run("3", "p2", null, 30, 30);
    migrate("0004_contacts");
    expect(db.query("SELECT * FROM contacts ORDER BY person_id").all()).toEqual([
      { person_id: "p1", username: "ana", first_seen_at: 10, last_seen_at: 20 },
      { person_id: "p2", username: null, first_seen_at: 30, last_seen_at: 30 },
    ]);
  });
});

describe("panel", () => {
  beforeEach(async () => {
    await addRule();
    await write("p1");
    await write("p2", message("guide", "p2"));
  });

  test("needs the owner", async () => {
    for (const path of ["/contacts", "/contacts.csv", "/contacts/p1"]) expect((await t.request(path)).headers.get("location")).toStartWith("/login");
    expect((await t.form("/contacts/p1/delete", {})).headers.get("location")).toStartWith("/login");
    expect(contacts()).toHaveLength(2);
  });
  test("add several tags, without repeats, and remove one", async () => {
    expect((await t.admin("/contacts/p1/tags", form({ tags: " VIP,  New   lead , vip,," }))).status).toBe(303);
    expect(tags()).toEqual(["p1:new lead", "p1:vip"]);
    expect(await (await t.admin("/contacts/p1")).text()).toContain("new lead");
    await t.admin("/contacts/p1/untag", form({ tag: "vip" }));
    expect(tags()).toEqual(["p1:new lead"]);
  });
  test.each([["  ,  ", "Write a tag."], ["x".repeat(31), "under 30 characters"], [Array.from({ length: 21 }, (_, i) => `t${i}`).join(), "up to 20 tags"]])(
    "a tag that does not fit saves nothing: %s",
    async (typed, error) => {
      const response = await t.admin("/contacts/p1/tags", form({ tags: typed }));
      expect(response.status).toBe(422);
      expect(await response.text()).toContain(error);
      expect(tags()).toEqual([]);
    },
  );
  test("filter by tag and username, in the list and in the file", async () => {
    await t.admin("/contacts/p2/tags", form({ tags: "vip" }));
    const listed = await (await t.admin("/contacts?tag=vip")).text();
    expect(listed).toContain('href="/contacts/p2"');
    expect(listed).not.toContain('href="/contacts/p1"');
    expect(listed).toContain('href="/contacts.csv?tag=vip"');
    expect((await rows("?tag=vip")).map((row) => row.split(",")[1])).toEqual(["p2"]);
    expect((await rows("?q=@AN")).map((row) => row.split(",")[1])).toEqual(["p1"]);
    expect(await rows("?tag=nobody")).toEqual([]);
  });
  test("shows 50 at a time, and exports all of them", async () => {
    const insert = t.sqlite.query("INSERT INTO contacts VALUES (?, NULL, 1, 1)");
    for (let i = 0; i < 60; i++) insert.run(`old${i}`);
    const first = await (await t.admin("/contacts")).text();
    expect(first.match(/href="\/contacts\/[^"]+"/g)).toHaveLength(50);
    expect(first).toContain('href="/contacts?page=2"');
    expect((await (await t.admin("/contacts?page=2")).text()).match(/href="\/contacts\/[^"]+"/g)).toHaveLength(12);
    expect(await rows()).toHaveLength(62);
  });
  test("the file downloads with a header in the chosen language", async () => {
    await t.admin("/contacts/p1/tags", form({ tags: "vip, buyer" }));
    const response = await t.admin("/contacts.csv", { headers: { "Accept-Language": "es" } });
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="keyreply-contacts-[\d-]+\.csv"$/);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).toContain("Usuario,ID de Instagram,Etiquetas,Primera vez,Última vez\r\n");
    expect(text).toContain("ana,p1,buyer; vip,");
  });
  test("deleting removes the person, keeps the statistics and never sends again", async () => {
    await t.admin("/contacts/p1/tags", form({ tags: "vip" }));
    const before = t.sends().length;
    expect((await t.admin("/contacts/p1/delete", { method: "POST" })).status).toBe(303);
    expect(contacts().map((contact) => contact.person_id)).toEqual(["p2"]);
    expect(tags()).toEqual([]);
    expect(t.sends()).toHaveLength(before);
    expect(t.sends()[0]).toMatchObject({ person_id: "", username: null, comment_id: null, status: "sent" });
    expect((await t.admin("/contacts/p1")).status).toBe(404);
  });
  test("what was still waiting for a deleted contact is not sent", async () => {
    await t.deliver(comment("guide", { person: "p3" }));
    await t.admin("/contacts/p3/delete", { method: "POST" });
    const calls = t.calls.length;
    await t.drain();
    expect(t.calls).toHaveLength(calls);
    expect(t.sends().at(-1)).toMatchObject({ status: "stopped", reason: "The contact was deleted." });
  });
  test("erasing everything also erases contacts", async () => {
    await t.admin("/contacts/p1/tags", form({ tags: "vip" }));
    await t.admin("/setup/erase", form({ confirm: "yes" }));
    expect(contacts()).toEqual([]);
    expect(tags()).toEqual([]);
  });
});

test("the file cannot smuggle formulas or break its columns", () => {
  const csv = toCsv(["a"], [{ personId: "1", username: '=cmd("x")', tags: ["@sum", 'say "hi"'], firstSeenAt: 0, lastSeenAt: 0 }]);
  expect(csv).toContain(`"'=cmd(""x"")",1,"'@sum; say ""hi""",1970-01-01T00:00:00.000Z`);
});
