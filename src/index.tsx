import { type Context, Hono } from "hono";
import { basicAuth } from "hono/basic-auth";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { secureHeaders } from "hono/secure-headers";
import { safeEqual, validSignature } from "./crypto";
import { connect, disconnect, recentMedia } from "./meta";
import { consume, housekeeping, receive } from "./process";
import { type RuleErrors, type RuleInput, getRule, listRules, parseRule, saveRule } from "./rules";
import { type Env, type SendJob, getSetting, loadConnection, verifyToken } from "./store";
import { ActivityPage, LegalPage, NotReadyPage, RuleForm, RulesPage, SetupPage } from "./views";

type App = { Bindings: Env };
const app = new Hono<App>();

app.use(secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'none'"], styleSrc: ["'self'"], scriptSrc: ["'self'"], imgSrc: ["'self'", "https:"],
    formAction: ["'self'"], baseUri: ["'none'"], frameAncestors: ["'none'"],
  },
  referrerPolicy: "same-origin",
}));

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

for (const page of ["privacy", "terms", "data-deletion"] as const) {
  app.get(`/${page}`, async (c) => {
    const saved = JSON.parse((await getSetting(c.env, "connection")) ?? "null");
    return c.html(<LegalPage page={page} account={saved?.username} email={saved?.contactEmail} />);
  });
}

// Everything below is the owner's panel.
app.use(async (c, next) => {
  const ready = (c.env.ADMIN_PASSWORD ?? "").length >= 12 && (c.env.ENCRYPTION_KEY ?? "").length >= 32;
  return ready ? next() : c.html(<NotReadyPage />, 503);
});
// ponytail: no lockout after wrong passwords; the 12-character minimum carries it. Add a rate-limit binding if that stops being enough.
app.use(basicAuth({
  realm: "KeyReply",
  verifyUser: async (user, password, c) => user === "admin" && (await safeEqual(password, (c as Context<App>).env.ADMIN_PASSWORD)),
}));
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

const problem = (env: Env) => getSetting(env, "connection_error");
const ruleId = (c: Context) => Number(c.req.param("id")) || 0;

app.get("/", async (c) => {
  const connection = await loadConnection(c.env);
  if (!connection) return c.redirect("/setup");
  const { results } = await c.env.DB.prepare("SELECT rule_id, COUNT(*) AS total FROM sends WHERE status = 'sent' GROUP BY rule_id").all<{ rule_id: number; total: number }>();
  const sent = new Map(results.map((row) => [row.rule_id, row.total]));
  return c.html(<RulesPage account={connection.username} problem={await problem(c.env)} rules={await listRules(c.env)} sent={sent} />);
});

async function showForm(c: Context<App>, rule: Partial<RuleInput>, id?: number, errors?: RuleErrors | null) {
  const connection = await loadConnection(c.env);
  if (!connection) return c.redirect("/setup");
  return c.html(
    <RuleForm account={connection.username} problem={await problem(c.env)} media={await recentMedia(connection)} rule={rule} id={id} errors={errors ?? {}} />,
    errors ? 422 : 200,
  );
}
app.get("/rules/new", (c) => showForm(c, { triggers: ["comment"] }));
app.get("/rules/:id", async (c) => {
  const rule = await getRule(c.env, ruleId(c));
  return rule ? showForm(c, rule, rule.id) : c.notFound();
});
const submit = async (c: Context<App>, id?: number) => {
  const current = id ? await getRule(c.env, id) : null;
  if (id && !current) return c.notFound();
  const { rule, errors } = parseRule({ ...(await c.req.parseBody({ all: true })), enabled: current?.enabled ?? true });
  if (errors) return showForm(c, rule, id, errors);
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
  return c.html(<ActivityPage account={connection.username} problem={await problem(c.env)} sends={await recentSends(c.env)} />);
});

async function showSetup(c: Context<App>, error?: string, contactEmail?: string) {
  const connection = await loadConnection(c.env);
  return c.html(
    <SetupPage
      origin={new URL(c.req.url).origin} account={connection?.username} problem={await problem(c.env)} error={error}
      contactEmail={contactEmail ?? connection?.contactEmail} verifyToken={await verifyToken(c.env)} lastEventAt={Number(await getSetting(c.env, "last_event_at"))}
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
app.post("/setup/erase", async (c) => {
  if ((await c.req.parseBody()).confirm !== "yes") return showSetup(c, "Tick the box to confirm before erasing.");
  const connection = await loadConnection(c.env);
  if (connection) await disconnect(connection);
  await c.env.DB.batch(["sends", "rules", "settings"].map((table) => c.env.DB.prepare(`DELETE FROM ${table}`)));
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
  at: new Date(send.created_at).toISOString(), ruleId: send.rule_id, kind: send.kind, username: send.username,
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
  return c.json({ id: await saveRule(c.env, rule), ...rule }, 201);
});
api.patch("/rules/:id", async (c) => {
  const current = await getRule(c.env, ruleId(c));
  if (!current) return c.json({ error: "No such rule" }, 404);
  const { rule, errors } = parseRule({ ...current, ...(await readBody(c)) });
  if (errors) return c.json({ errors }, 422);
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
