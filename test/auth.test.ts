import { afterEach, beforeEach, expect, test } from "bun:test";
import worker from "../src/index";
import { ORIGIN, OWNER_PASSWORD, cookieOf, restoreFetch, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => void (t = await setup()));
afterEach(restoreFetch);
const login = (fields = {}, headers = {}) => t.form("/login", { email: "me@brand.com", password: OWNER_PASSWORD, next: "/", ...fields }, headers);
const open = (cookie: string, path = "/") => t.request(path, { headers: { Cookie: cookie } });
const users = () => t.sqlite.query('SELECT email FROM "user"').all();

test("a new install asks to create the account, and only the admin password can", async () => {
  expect((await t.request("/login")).headers.get("location")).toBe("/welcome");
  const wrong = await t.claim({ code: "not the admin password" });
  expect(wrong.status).toBe(401);
  expect(cookieOf(wrong)).toBe("");
  expect(users()).toEqual([]);
  const created = await t.claim();
  expect(created.headers.get("location")).toBe("/");
  expect((await open(cookieOf(created))).status).toBe(200);
});
test("signs in, goes where the person was going, signs out for real", async () => {
  await t.claim();
  expect((await t.request("/activity")).headers.get("location")).toBe("/login?next=%2Factivity");
  const response = await login({ next: "/activity" });
  expect(response.headers.get("location")).toBe("/activity");
  const cookie = cookieOf(response);
  const raw = response.headers.getSetCookie().join();
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(raw).toContain(flag);
  expect((await open(cookie)).status).toBe(200);
  await t.request("/logout", { method: "POST", headers: { Cookie: cookie, Origin: ORIGIN, "Sec-Fetch-Site": "same-origin" } });
  expect((await open(cookie)).status).toBe(303); // the old cookie is dead, not just forgotten by the browser
});
test("wrong email and wrong password look the same", async () => {
  await t.claim();
  const pages = await Promise.all([login({ password: "wrong password 1" }), login({ email: "other@brand.com" })].map(async (r) => ((await r).status + (await (await r).text()).replaceAll("other@", "me@"))));
  expect(pages[0]).toBe(pages[1]);
  expect(pages[0]).toStartWith("401");
});
test("never sends the owner to another site after signing in", async () => {
  await t.claim();
  for (const next of ["https://evil.test", "//evil.test", "/\\evil.test", "javascript:alert(1)", "/.//evil.test", `/.//${new URL(ORIGIN).host}//evil.test`, "/x/..//evil.test"]) {
    t.sqlite.exec("DELETE FROM rateLimit");
    const location = (await login({ next })).headers.get("location")!;
    expect(new URL(location, ORIGIN).origin).toBe(ORIGIN);
  }
});
test("guessing is limited per address, for sign-in and for the admin password", async () => {
  await t.claim();
  t.sqlite.exec("DELETE FROM rateLimit");
  const from = (ip: string) => ({ "cf-connecting-ip": ip });
  for (const guess of [(ip: string) => login({ password: "wrong password 1" }, from(ip)), (ip: string) => t.claim({ code: "wrong" }, from(ip))]) {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await guess("203.0.113.5")).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429]);
    expect((await guess("198.51.100.7")).status).toBe(401);
  }
  expect((await login({}, from("203.0.113.5"))).status).toBe(429); // even the right password waits
  t.env.API_LIMIT.limit = async () => ({ success: false });
  expect((await t.json("/api/rules")).status).toBe(429);
});
test("recovering: new email and password, old ones and every session stop working, still one account", async () => {
  const old = cookieOf(await t.claim());
  const recovered = await t.claim({ email: "New@Brand.com", password: "another long password" });
  expect((await open(cookieOf(recovered))).status).toBe(200);
  expect((await open(old)).status).toBe(303);
  expect((await login()).status).toBe(401);
  expect((await login({ email: "new@brand.com", password: "another long password" })).status).toBe(303);
  expect(users()).toEqual([{ email: "new@brand.com" }]);
});
test("a creation that stopped halfway can be finished", async () => {
  await t.claim();
  t.sqlite.exec("DELETE FROM account");
  expect((await t.claim()).headers.get("location")).toBe("/");
  expect((await login()).status).toBe(303);
});
test("nobody can sign up or claim through Better Auth's own endpoints", async () => {
  const post = (path: string, body: object) => t.request(`/api/auth${path}`, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: ORIGIN } });
  expect((await post("/sign-up/email", { email: "x@x.com", password: "a long password here", name: "x" })).ok).toBe(false);
  expect((await post("/owner/claim", { code: "wrong", email: "x@x.com", password: "a long password here" })).status).toBe(401);
  expect(users()).toEqual([]);
});
test("a forged cookie, a session from another key, and other sites' forms are refused", async () => {
  const cookie = cookieOf(await t.claim());
  expect((await open(cookie.replace(/.{4}$/, "AAAA"))).status).toBe(303);
  expect((await login({}, { Origin: "https://evil.test", "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
  t.env.ENCRYPTION_KEY = "z".repeat(40);
  expect((await open(cookie)).status).toBe(303);
});
test("the panel session does not open the API, and passwords are stored hashed", async () => {
  const cookie = cookieOf(await t.claim());
  expect((await open(cookie, "/api/rules")).status).toBe(401);
  expect(JSON.stringify(t.sqlite.query("SELECT * FROM account").all())).not.toContain(OWNER_PASSWORD);
});
test("weak passwords and bad emails are explained", async () => {
  for (const bad of [{ password: "short" }, { email: "nope" }]) {
    const response = await t.claim(bad);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("at least 12 characters");
  }
});
test("the hourly job forgets expired sessions and old addresses, not live ones", async () => {
  await t.claim();
  t.sqlite.exec("UPDATE rateLimit SET lastRequest = 0");
  await worker.scheduled({} as any, t.env);
  const count = (table: string) => (t.sqlite.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as any).n;
  expect([count("session"), count("rateLimit")]).toEqual([1, 0]);
  t.sqlite.exec("UPDATE session SET expiresAt = '2020-01-01T00:00:00.000Z'");
  await worker.scheduled({} as any, t.env);
  expect(count("session")).toBe(0);
});
test("the database itself refuses a second owner or a second password", async () => {
  await t.claim();
  const copy = (table: string, columns: string) => () => t.sqlite.exec(`INSERT INTO "${table}" SELECT ${columns} FROM "${table}"`);
  expect(copy("user", "'other', name, 'other@x.com', emailVerified, image, createdAt, updatedAt")).toThrow("UNIQUE");
  expect(copy("account", "'other', accountId, providerId, userId, accessToken, refreshToken, idToken, accessTokenExpiresAt, refreshTokenExpiresAt, scope, password, createdAt, updatedAt")).toThrow("UNIQUE");
});
test("recovery ends sessions after changing the password, not before", async () => {
  await t.claim();
  const order: string[] = [];
  const prepare = t.env.DB.prepare;
  t.env.DB.prepare = (sql: string) => {
    const [, step] = sql.match(/^(update "account"|delete from "session")/i) ?? [];
    if (step) order.push(step.toLowerCase());
    return prepare(sql);
  };
  await t.claim({ password: "another long password" });
  expect(order).toEqual(['update "account"', 'delete from "session"']);
});
test("the hourly job still cleans activity if the account tables are missing", async () => {
  t.sqlite.exec('DROP TABLE session; DROP TABLE rateLimit; INSERT INTO sends (event_id, kind, person_id, created_at, updated_at) VALUES ("old", "comment", "p", 0, 0)'.replaceAll('"', "'"));
  await worker.scheduled({} as any, t.env).catch(() => {});
  expect(t.sends()).toEqual([]);
});
