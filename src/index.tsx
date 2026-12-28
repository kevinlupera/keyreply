import { type Context, Hono } from "hono";
import { basicAuth } from "hono/basic-auth";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import type { Child } from "hono/jsx";
import { languageDetector } from "hono/language";
import { secureHeaders } from "hono/secure-headers";
import { authPost, createAuth, hasOwner } from "./auth";
import { PAGE_SIZE, addTags, allContacts, deleteContact, getContact, listContacts, listTags, removeTag, toCsv } from "./contacts";
import { safeEqual, validSignature } from "./crypto";
import { LANGUAGES, type Language, type Message, type Text, translate } from "./i18n";
import type { Flow } from "./flow";
import { linkOrigin, openLink } from "./links";
import { connect, disconnect, recentMedia, subscribe } from "./meta";
import { consume, housekeeping, receive } from "./process";
import { type RuleErrors, type RuleInput, getRule, listRules, parseRule, saveRule } from "./rules";
import { loadStats, ruleNumbers } from "./stats";
import { type Env, type SendJob, getSetting, loadConnection, setSetting, verifyToken } from "./store";
import { ActivityPage, ClaimPage, ContactPage, ContactsPage, FlowPage, LegalPage, LoginPage, NotReadyPage, PageLanguage, RuleForm, RulesPage, SetupPage } from "./views";

type App = { Bindings: Env };
const app = new Hono<App>();

// Public, and before the headers and cookies of the panel: the shop on the other side should see a normal visit.
app.get("/l/:id/:signature", openLink);

app.use(secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'none'"], styleSrc: ["'self'"], scriptSrc: ["'self'"], imgSrc: ["'self'", "https:"],
    formAction: ["'self'"], baseUri: ["'none'"], frameAncestors: ["'none'"],
  },
  referrerPolicy: "same-origin",
}));

// Follows the browser until the person picks a language with ?lang=, which a cookie then remembers.
// Lax, not the default Strict: arriving from a link on another site would otherwise lose the choice.
const detectLanguage = languageDetector({ supportedLanguages: Object.keys(LANGUAGES), fallbackLanguage: "en", cookieOptions: { path: "/", sameSite: "Lax", secure: true, httpOnly: true, maxAge: 31536000 } });
app.use((c, next) => (c.req.path === "/webhook" || c.req.path.startsWith("/api/") ? next() : detectLanguage(c, next)));
const page = (c: Context<App>, content: Child, status: 200 | 400 | 401 | 422 | 429 | 503 = 200) =>
  c.html(<PageLanguage.Provider value={(c.get("language") as Language) ?? "en"}>{content}</PageLanguage.Provider>, status);

app.onError((error, c) => {
  if ("getResponse" in error) return (error as any).getResponse();
  console.error(error);
  return c.text("Something went wrong. Try again in a minute.", 500);
});

// Public: Instagram's webhook and the pages Meta asks for before publishing an app.
app.get("/webhook", async (c) => {
  const { "hub.mode": mode, "hub.verify_token": given, "hub.challenge": challenge } = c.req.query();
  if (mode !== "subscribe" || !(await safeEqual(given ?? "", await verifyToken(c.env)))) return c.text("Forbidden", 403);
  return c.text(challenge ?? "");
});

app.post("/webhook", bodyLimit({ maxSize: 1024 * 1024 }), async (c) => {
  const connection = await loadConnection(c.env);
  if (!connection) return c.text("Not connected", 503);
  const body = await c.req.text();
  if (!(await validSignature(connection.appSecret, body, c.req.header("x-hub-signature-256")))) return c.text("Bad signature", 401);
  let payload: unknown = null;
  try {
    payload = JSON.parse(body);
  } catch {
    // Signed but unreadable. Answer 200, or Meta repeats it for 36 hours.
  }
  await receive(c.env, connection, payload);
  return c.text("ok");
});

for (const name of ["privacy", "terms", "data-deletion"] as const) {
  app.get(`/${name}`, async (c) => {
    const saved = JSON.parse((await getSetting(c.env, "connection")) ?? "null");
    return page(c, <LegalPage page={name} account={saved?.username} email={saved?.contactEmail} />);
  });
}

// Everything below is the owner's panel.
app.use(async (c, next) => {
  const ready = (c.env.ADMIN_PASSWORD ?? "").length >= 12 && (c.env.ENCRYPTION_KEY ?? "").length >= 32;
  return ready ? next() : page(c, <NotReadyPage />, 503);
});
app.use(csrf());
// csrf() looks at form posts only. Browsers already block JSON from other sites; this does not depend on that.
app.use(async (c, next) => {
  const origin = c.req.header("origin");
  return origin && origin !== new URL(c.req.url).origin ? c.text("Forbidden", 403) : next();
});
app.use(async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

app.all("/api/auth/*", (c) => createAuth(c.env, new URL(c.req.url).origin).handler(c.req.raw));

// Only paths on this site, so a crafted link cannot send the owner elsewhere after signing in.
function safePath(c: Context, path: unknown): string {
  const { origin } = new URL(c.req.url);
  const url = typeof path === "string" && URL.canParse(path, origin) ? new URL(path, origin) : null;
  // "/.//evil.test" is on this site until it becomes "//evil.test", which browsers read as another one.
  return url?.origin === origin && !url.pathname.startsWith("//") ? url.pathname + url.search : "/";
}
function withCookies(c: Context, location: string, from: Response) {
  for (const cookie of from.headers.getSetCookie()) c.header("Set-Cookie", cookie, { append: true });
  return c.redirect(location, 303);
}
const TOO_MANY: Text = "Too many attempts. Wait a minute and try again.";

app.get("/login", async (c) => {
  if (!(await hasOwner(c.env))) return c.redirect("/welcome");
  return page(c, <LoginPage next={safePath(c, c.req.query("next"))} />);
});
app.post("/login", async (c) => {
  const form = await c.req.parseBody();
  const email = String(form.email ?? "").trim();
  const next = safePath(c, form.next);
  const result = await authPost(c.env, c.req.raw, "/sign-in/email", { email, password: String(form.password ?? "") });
  if (result.ok) return withCookies(c, next, result);
  const limited = result.status === 429;
  return page(c, <LoginPage next={next} email={email} error={limited ? TOO_MANY : "The email or the password is not right."} />, limited ? 429 : 401);
});

// Creates the owner's account on a new install, and recovers it later.
app.get("/welcome", async (c) => page(c, <ClaimPage exists={await hasOwner(c.env)} />));
app.post("/welcome", async (c) => {
  const form = await c.req.parseBody();
  const text = (name: string) => String(form[name] ?? "");
  const email = text("email").trim();
  const claim = await authPost(c.env, c.req.raw, "/owner/claim", { code: text("code").trim(), email, password: text("password") });
  if (claim.ok) {
    const session = await authPost(c.env, c.req.raw, "/sign-in/email", { email, password: text("password") });
    return withCookies(c, "/", session);
  }
  const errors: Record<number, Text> = { 400: "Use a valid email and a password of at least 12 characters.", 401: "That is not the admin password from Cloudflare.", 429: TOO_MANY };
  const error = errors[claim.status] ?? "That did not work. Try again in a minute.";
  return page(c, <ClaimPage exists={await hasOwner(c.env)} email={email} error={error} />, claim.status as 400);
});

app.post("/logout", async (c) => withCookies(c, "/login", await authPost(c.env, c.req.raw, "/sign-out", {})));

// Scripts and agents use the admin password; people use their account.
app.use("/api/*", async (c, next) => {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  // One IPv6 connection owns a whole /64, so count that instead of the single address.
  const { success } = await c.env.API_LIMIT.limit({ key: ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip });
  return success ? next() : c.json({ error: TOO_MANY }, 429);
});
app.use("/api/*", basicAuth({
  realm: "KeyReply API",
  verifyUser: async (user, password, c) => user === "admin" && (await safeEqual(password, (c as Context<App>).env.ADMIN_PASSWORD)),
}));
app.use(async (c, next) => {
  if (c.req.path.startsWith("/api/")) return next();
  const session = await createAuth(c.env, new URL(c.req.url).origin).api.getSession({ headers: c.req.raw.headers });
  if (session) return next();
  return c.redirect(c.req.method === "GET" && c.req.path !== "/" ? `/login?next=${encodeURIComponent(c.req.path)}` : "/login", 303);
});

const problem = (env: Env) => getSetting(env, "connection_error");
const ruleId = (c: Context) => Number(c.req.param("id")) || 0;

app.get("/", async (c) => {
  const connection = await loadConnection(c.env);
  if (!connection) return c.redirect("/setup");
  const { results } = await c.env.DB.prepare("SELECT rule_id, COUNT(*) AS total FROM sends WHERE status = 'sent' GROUP BY rule_id").all<{ rule_id: number; total: number }>();
  const sent = new Map(results.map((row) => [row.rule_id, row.total]));
  return page(c, <RulesPage account={connection.username} problem={await problem(c.env)} rules={await listRules(c.env)} sent={sent} />);
});

async function showForm(c: Context<App>, rule: Partial<RuleInput>, id?: number, errors?: RuleErrors | null) {
  const connection = await loadConnection(c.env);
  if (!connection) return c.redirect("/setup");
  return page(c,
    <RuleForm account={connection.username} problem={await problem(c.env)} media={await recentMedia(connection)} rule={rule} id={id} numbers={id ? await ruleNumbers(c.env, id) : undefined} errors={errors ?? {}} />,
    errors ? 422 : 200,
  );
}
const newFlow = (text = "", link?: { label: string; url: string }): Flow => ({
  start: { x: 0, y: 0 },
  nodes: { first: { type: "message", text, buttons: link ? [{ id: "link", ...link }] : [], x: 340, y: 0 } },
  wires: { "start:next": "first" },
});
async function showFlow(c: Context<App>, rule: Partial<RuleInput> & { flow: Flow }, options: { id?: number; error?: Text; arrange?: boolean } = {}) {
  const connection = await loadConnection(c.env);
  if (!connection) return c.redirect("/setup");
  const { id, error, arrange = false } = options;
  // How many messages each step sent, how many people took each button, and how many opened its link.
  const { results } = await c.env.DB.prepare(
    `SELECT node AS key, COUNT(*) AS total FROM sends WHERE rule_id = ?1 AND status = 'sent' AND node IS NOT NULL GROUP BY 1
     UNION ALL SELECT via, COUNT(*) FROM sends WHERE rule_id = ?1 AND kind = 'tap' GROUP BY 1
     UNION ALL SELECT node || '#linked', COUNT(*) FROM sends WHERE rule_id = ?1 AND status = 'sent' AND clicked_at IS NOT NULL GROUP BY 1
     UNION ALL SELECT node || '#clicked', COUNT(*) FROM sends WHERE rule_id = ?1 AND status = 'sent' AND clicked_at > 0 GROUP BY 1`,
  ).bind(id ?? 0).all<{ key: string; total: number }>();
  const counts = Object.fromEntries(results.map((row) => [row.key, row.total]));
  return page(c, <FlowPage rule={rule} id={id} media={await recentMedia(connection)} counts={counts} numbers={await ruleNumbers(c.env, id ?? 0)} arrange={arrange} unsaved={Boolean(error)} error={error} />, error ? 422 : 200);
}
app.get("/flows/new", (c) => showFlow(c, { triggers: ["comment"], flow: newFlow() }));
app.get("/rules/new", (c) => showForm(c, { triggers: ["comment"] }));
app.get("/rules/:id", async (c) => {
  const rule = await getRule(c.env, ruleId(c));
  if (!rule) return c.notFound();
  if (rule.flow) return showFlow(c, { ...rule, flow: rule.flow }, { id: rule.id });
  if (c.req.query("flow") === undefined) return showForm(c, rule, rule.id);
  const link = rule.buttonUrl ? { label: rule.buttonTitle!, url: rule.buttonUrl } : undefined;
  return showFlow(c, { ...rule, flow: newFlow(rule.message, link) }, { id: rule.id });
});
// Installs from before flows did not ask Instagram for button taps. Without them a flow goes silent at its first button.
async function turnOnTaps(c: Context<App>): Promise<Text | null> {
  if ((await getSetting(c.env, "taps")) === "on") return null;
  const connection = await loadConnection(c.env);
  if (!connection) return "Instagram did not turn on button taps. Try again in a minute.";
  const problem = await subscribe(c.env, new URL(c.req.url).origin, connection);
  if (problem) console.error(problem.text, problem.vars);
  return problem && "Instagram did not turn on button taps. Try again in a minute.";
}
const submit = async (c: Context<App>, id?: number) => {
  const current = id ? await getRule(c.env, id) : null;
  if (id && !current) return c.notFound();
  const { rule, errors } = parseRule({ ...(await c.req.parseBody({ all: true })), enabled: current?.enabled ?? true });
  if (errors && rule.flow) return showFlow(c, { ...rule, flow: rule.flow }, { id, error: Object.values(errors)[0] });
  if (errors) return showForm(c, rule, id, errors);
  if (rule.flow) {
    const problem = await turnOnTaps(c);
    if (problem) return showFlow(c, { ...rule, flow: rule.flow }, { id, error: problem });
  }
  await saveRule(c.env, rule, id);
  return c.redirect("/", 303);
};
app.post("/rules", (c) => submit(c));
app.post("/rules/:id", (c) => submit(c, ruleId(c)));
app.post("/rules/:id/toggle", async (c) => {
  await c.env.DB.prepare("UPDATE rules SET enabled = 1 - enabled WHERE id = ?").bind(ruleId(c)).run();
  return c.redirect("/", 303);
});
app.post("/rules/:id/reset", async (c) => {
  await c.env.DB.prepare("UPDATE rules SET reset_at = ? WHERE id = ?").bind(Date.now(), ruleId(c)).run();
  return c.redirect(`/rules/${ruleId(c)}`, 303);
});
const removeRule = (env: Env, id: number) => env.DB.prepare("DELETE FROM rules WHERE id = ?").bind(id).run();
app.post("/rules/:id/delete", async (c) => {
  await removeRule(c.env, ruleId(c));
  return c.redirect("/", 303);
});

const recentSends = async (env: Env) => (await env.DB.prepare(
  `SELECT sends.*, rules.keywords FROM sends LEFT JOIN rules ON rules.id = sends.rule_id ORDER BY sends.id DESC LIMIT 100`,
).all<Record<string, any>>()).results;
app.get("/activity", async (c) => {
  const connection = await loadConnection(c.env);
  if (!connection) return c.redirect("/setup");
  // Cloudflare knows the visitor's time zone, so days start at their midnight.
  const timeZone = String(c.req.raw.cf?.timezone ?? "UTC");
  return page(c,
    <ActivityPage account={connection.username} problem={await problem(c.env)} sends={await recentSends(c.env)} stats={await loadStats(c.env, timeZone)} />,
  );
});

const contactFilter = (c: Context<App>) => ({ tag: c.req.query("tag") ?? "", search: c.req.query("q") ?? "" });
async function panelAccount(c: Context<App>) {
  return { account: (await loadConnection(c.env))?.username, problem: await problem(c.env) };
}
app.get("/contacts", async (c) => {
  const filter = contactFilter(c);
  const current = Math.min(1_000_000, Math.max(1, Math.trunc(Number(c.req.query("page"))) || 1));
  const { contacts, total } = await listContacts(c.env, filter, current);
  return page(c,
    <ContactsPage {...await panelAccount(c)} contacts={contacts} total={total} filter={filter} tags={await listTags(c.env)} page={current} pages={Math.ceil(total / PAGE_SIZE)} />,
  );
});
app.get("/contacts.csv", async (c) => {
  const language = (c.get("language" as never) as Language | undefined) ?? "en";
  const header = (["Username", "Instagram ID", "Tags", "First time", "Last time"] satisfies Text[]).map((text) => translate(language, text));
  c.header("Content-Type", "text/csv; charset=utf-8");
  c.header("Content-Disposition", `attachment; filename="keyreply-contacts-${new Date().toISOString().slice(0, 10)}.csv"`);
  return c.body(toCsv(header, await allContacts(c.env, contactFilter(c))));
});

const contactPath = (personId: string) => `/contacts/${encodeURIComponent(personId)}`;
async function showContact(c: Context<App>, personId: string, error?: Text, typed?: string) {
  const contact = await getContact(c.env, personId);
  if (!contact) return c.notFound();
  return page(c, <ContactPage {...await panelAccount(c)} contact={contact} tags={await listTags(c.env)} error={error} typed={typed} />, error ? 422 : 200);
}
app.get("/contacts/:id", (c) => showContact(c, c.req.param("id")));
app.post("/contacts/:id/tags", async (c) => {
  const id = c.req.param("id");
  const typed = String((await c.req.parseBody()).tags ?? "");
  const error = await addTags(c.env, id, typed);
  return error ? showContact(c, id, error, typed) : c.redirect(contactPath(id), 303);
});
app.post("/contacts/:id/untag", async (c) => {
  const id = c.req.param("id");
  await removeTag(c.env, id, String((await c.req.parseBody()).tag ?? ""));
  return c.redirect(contactPath(id), 303);
});
app.post("/contacts/:id/delete", async (c) => {
  await deleteContact(c.env, c.req.param("id"));
  return c.redirect("/contacts", 303);
});

async function showSetup(c: Context<App>, error?: Message, contactEmail?: string) {
  const connection = await loadConnection(c.env);
  return page(c,
    <SetupPage
      origin={new URL(c.req.url).origin} account={connection?.username} problem={await problem(c.env)} error={error}
      contactEmail={contactEmail ?? connection?.contactEmail} verifyToken={await verifyToken(c.env)} lastEventAt={Number(await getSetting(c.env, "last_event_at"))} countsLinks={Boolean(await linkOrigin(c.env))}
    />,
    error ? 422 : 200,
  );
}
app.get("/setup", (c) => showSetup(c));
app.post("/setup/connect", async (c) => {
  const form = await c.req.parseBody();
  const field = (name: string) => String(form[name] ?? "").trim();
  const contactEmail = field("contactEmail");
  const error = await connect(c.env, new URL(c.req.url).origin, { appSecret: field("appSecret"), token: field("token"), contactEmail });
  return error ? showSetup(c, error, contactEmail) : c.redirect("/setup", 303);
});
app.post("/setup/links", async (c) => {
  const on = (await c.req.parseBody()).on === "yes";
  await setSetting(c.env, "link_origin", on ? new URL(c.req.url).origin : null);
  return c.redirect("/setup", 303);
});
app.post("/setup/erase", async (c) => {
  if ((await c.req.parseBody()).confirm !== "yes") return showSetup(c, { text: "Tick the box to confirm before erasing." });
  const connection = await loadConnection(c.env);
  if (connection) await disconnect(connection);
  await c.env.DB.batch(["contact_tags", "contacts", "sends", "rules", "settings"].map((table) => c.env.DB.prepare(`DELETE FROM ${table}`)));
  return c.redirect("/setup", 303);
});

// The same actions for scripts and AI agents, with the same password.
const api = new Hono<App>();
const readBody = async (c: Context) => {
  const body = await c.req.json().catch(() => null);
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
};
api.get("/status", async (c) => {
  const connection = await loadConnection(c.env);
  const { results } = await c.env.DB.prepare("SELECT status, COUNT(*) AS total FROM sends GROUP BY status").all<{ status: string; total: number }>();
  const lastEventAt = Number(await getSetting(c.env, "last_event_at"));
  return c.json({
    connected: Boolean(connection), account: connection?.username ?? null, problem: await problem(c.env),
    lastEventAt: lastEventAt ? new Date(lastEventAt).toISOString() : null,
    sends: Object.fromEntries(results.map((row) => [row.status, row.total])),
  });
});
api.get("/activity", async (c) => c.json((await recentSends(c.env)).map((send) => ({
  at: new Date(send.created_at).toISOString(), ruleId: send.rule_id, step: send.node, kind: send.kind, username: send.username,
  status: send.status, reason: send.reason, publicReply: send.public_reply,
}))));
api.get("/media", async (c) => {
  const connection = await loadConnection(c.env);
  return connection ? c.json((await recentMedia(connection)).map(({ id, caption }) => ({ id, caption }))) : c.json({ error: "Connect Instagram first" }, 409);
});
api.get("/rules", async (c) => c.json(await listRules(c.env)));
api.post("/rules", async (c) => {
  const { rule, errors } = parseRule(await readBody(c));
  if (errors) return c.json({ errors }, 422);
  const problem = rule.flow && (await turnOnTaps(c));
  if (problem) return c.json({ errors: { flow: problem } }, 502);
  return c.json({ id: await saveRule(c.env, rule), ...rule }, 201);
});
api.patch("/rules/:id", async (c) => {
  const current = await getRule(c.env, ruleId(c));
  if (!current) return c.json({ error: "No such rule" }, 404);
  const { rule, errors } = parseRule({ ...current, ...(await readBody(c)) });
  if (errors) return c.json({ errors }, 422);
  const problem = rule.flow && (await turnOnTaps(c));
  if (problem) return c.json({ errors: { flow: problem } }, 502);
  return c.json({ id: await saveRule(c.env, rule, current.id), ...rule });
});
api.delete("/rules/:id", async (c) => {
  if (!(await getRule(c.env, ruleId(c)))) return c.json({ error: "No such rule" }, 404);
  await removeRule(c.env, ruleId(c));
  return c.json({ deleted: ruleId(c) });
});
app.route("/api", api);

export default {
  fetch: app.fetch,
  queue: (batch: MessageBatch<SendJob>, env: Env) => consume(env, batch),
  scheduled: (_: ScheduledController, env: Env) => housekeeping(env),
};
