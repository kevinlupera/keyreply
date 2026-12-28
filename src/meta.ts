import type { Message, Text } from "./i18n";
import type { Incoming, Rule } from "./rules";
import { type Connection, type Env, saveConnection, setSetting, verifyToken } from "./store";

type Json = Record<string, any>;
export type Result = { status: number; body: Json };

const GRAPH = "https://graph.facebook.com/v27.0";
const FIELDS = ["comments", "live_comments", "messages"];
const NEEDED_SCOPES = ["instagram_basic", "instagram_manage_messages", "instagram_manage_comments"];

const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);
const object = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const hideSecrets = (text: string) => text.replace(/EA[A-Za-z0-9]{20,}|\d+\|[\w-]+|\b[0-9a-f]{32}\b/gi, "[hidden]");

// status 0 = no answer: the call may still have reached Instagram.
async function graph(token: string, path: string, options: { method?: string; query?: Record<string, string>; body?: Json } = {}): Promise<Result> {
  const url = `${GRAPH}${path}${options.query ? `?${new URLSearchParams(options.query)}` : ""}`;
  try {
    const response = await fetch(url, {
      method: options.method ?? "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const body = object(await response.json());
    // Error text reaches the panel and the activity log, and Meta sometimes quotes the credential it rejected.
    if (body.error?.message) body.error.message = hideSecrets(String(body.error.message));
    return { status: response.status, body };
  } catch {
    return { status: 0, body: {} };
  }
}

export interface IncomingEvent extends Incoming {
  eventId: string;
  personId: string;
  username: string | null;
  commentId: string | null;
}

// Tolerates any shape: one odd entry must not stop the others in the same delivery.
export function parseEvents(payload: unknown, accountId: string): IncomingEvent[] {
  const events: IncomingEvent[] = [];
  for (const entry of list(object(payload).entry)) {
    if (String(entry.id) !== accountId) continue;
    for (const change of list(entry.changes)) {
      const { field } = change;
      const value = object(change.value);
      const commentId = value.id ?? value.comment_id;
      if (!/^(live_)?comments$/.test(field) || !commentId || !value.from?.id || typeof value.text !== "string") continue;
      // Our own comments and public replies come back as events too.
      if (String(value.from.id) === accountId || value.from.self_ig_scoped_id) continue;
      events.push({
        eventId: `comment:${commentId}`,
        kind: field === "comments" ? "comment" : "live",
        text: value.text,
        // A comment on an ad names the ad's copy of the post first, then the original.
        mediaIds: [value.media?.id, value.media?.original_media_id].filter(Boolean).map(String),
        personId: String(value.from.id),
        username: typeof value.from.username === "string" ? value.from.username : null,
        commentId: String(commentId),
      });
    }
    for (const { sender, message } of list(entry.messaging)) {
      if (!message?.mid || message.is_echo || typeof message.text !== "string" || !sender?.id || String(sender.id) === accountId) continue;
      events.push({
        eventId: `message:${message.mid}`,
        kind: message.reply_to?.story ? "story" : "message",
        text: message.text,
        mediaIds: [],
        personId: String(sender.id),
        username: null,
        commentId: null,
      });
    }
  }
  return events;
}

export function sendReply(connection: Connection, rule: Rule, to: { personId: string; commentId: string | null }): Promise<Result> {
  const message = rule.buttonUrl
    ? { attachment: { type: "template", payload: { template_type: "button", text: rule.message, buttons: [{ type: "web_url", url: rule.buttonUrl, title: rule.buttonTitle }] } } }
    : { text: rule.message };
  const recipient = to.commentId ? { comment_id: to.commentId } : { id: to.personId };
  return graph(connection.token, `/${connection.accountId}/messages`, { method: "POST", body: { recipient, message } });
}

export function sendPublicReply(connection: Connection, commentId: string, message: string): Promise<Result> {
  return graph(connection.token, `/${commentId}/replies`, { method: "POST", body: { message } });
}

const reason = (text: Text): string => text;
export type Outcome = { status: "sent" | "waiting" | "unknown" | "failed"; reason: string | null; reconnect?: boolean };

// App, user, Page and account limits, plus the private-replies cap.
const LIMIT_CODES = [4, 17, 32, 613, 80002, 80006];
// "Thread does not exist", which Instagram also answers to every new conversation once an account opened too many.
const NEW_CONVERSATION_BLOCK = 2534001;

export function readOutcome({ status, body }: Result): Outcome {
  if (status === 200 && body.message_id) return { status: "sent", reason: null };
  const { code, error_subcode: subcode, message } = body.error ?? {};
  if (LIMIT_CODES.includes(code) || subcode === NEW_CONVERSATION_BLOCK) {
    return { status: "waiting", reason: reason("Instagram asked to slow down. KeyReply will try again.") };
  }
  // Codes 1 and 2 can arrive after the message was delivered, so sending again could repeat it.
  if (!body.error || status >= 500 || code === 1 || code === 2) {
    return { status: "unknown", reason: reason("Instagram did not confirm this one. It may have arrived, so it was not sent again.") };
  }
  if (code === 190) return { status: "failed", reason: reason("Instagram rejected the access token."), reconnect: true };
  return { status: "failed", reason: `Instagram said: ${String(message ?? "unknown error").slice(0, 200)} (code ${code})` };
}

export async function recentMedia(connection: Connection): Promise<{ id: string; caption: string; image: string | null }[]> {
  const { body } = await graph(connection.token, `/${connection.accountId}/media`, {
    query: { fields: "id,caption,media_type,media_url,thumbnail_url", limit: "24" },
  });
  return (body.data ?? []).map((item: Json) => ({
    id: item.id,
    caption: item.caption ?? "",
    image: item.thumbnail_url ?? (item.media_type === "VIDEO" ? null : item.media_url) ?? null,
  }));
}

// Two pasted values in, a working connection out. Returns the problem in words the person can act on.
export async function connect(env: Env, origin: string, input: { appSecret: string; token: string; contactEmail: string }): Promise<Message | null> {
  const { appSecret, token, contactEmail } = input;
  if (!/^[0-9a-f]{32}$/i.test(appSecret)) return { text: "The app secret should be 32 letters and numbers. Copy it again from App settings, Basic." };
  if (!/^EA/.test(token)) return { text: "That does not look like the right token. It should start with EA. Generate it under API setup with Unified login." };
  if (!/^\S+@\S+\.\S+$/.test(contactEmail)) return { text: "Add a contact email. It is shown on your privacy page." };

  const app = await graph(token, "/app", { query: { fields: "id" } });
  if (app.status === 0) return { text: "Instagram did not answer. Try again in a minute." };
  if (!app.body.id) return { text: "Instagram rejected the token. Generate a new one and paste it again." };
  const appToken = `${app.body.id}|${appSecret}`;
  const debug = await graph(appToken, "/debug_token", { query: { input_token: token } });
  if (!debug.body.data?.is_valid) return { text: "The app secret and the token do not belong to the same app. Copy both from the same app." };
  const missing = NEEDED_SCOPES.filter((scope) => !debug.body.data.scopes?.includes(scope));
  if (missing.length) return { text: "The token is missing permissions: {list}. Add them to your configuration and generate a new token.", vars: { list: missing.join(", ") } };

  const accounts = (await graph(token, "/me/assigned_instagram_accounts", { query: { fields: "id,username" } })).body.data ?? [];
  if (!accounts.length) return { text: "The token does not include an Instagram account. Add business_management to your configuration, then generate a new token." };
  // One account per install.
  if (accounts.length > 1) return { text: "The token includes {count} accounts ({list}). Generate one that includes only the account you want here.", vars: { count: accounts.length, list: accounts.map((account: Json) => `@${account.username}`).join(", ") } };

  // Instagram calls GET /webhook while this request runs, so the verify token must exist first.
  const webhook = await graph(appToken, `/${app.body.id}/subscriptions`, {
    method: "POST",
    body: { object: "instagram", callback_url: `${origin}/webhook`, verify_token: await verifyToken(env), fields: FIELDS.join(",") },
  });
  if (!webhook.body.success) return { text: "Instagram could not reach this address: {message}. If you just deployed, wait a minute and try again.", vars: { message: webhook.body.error?.message ?? "?" } };

  await saveConnection(env, { appId: app.body.id, accountId: accounts[0].id, username: accounts[0].username, contactEmail, appSecret, token });
  const subscribed = await graph(token, `/${accounts[0].id}/subscribed_apps`, { method: "POST", body: { subscribed_fields: FIELDS } });
  if (!subscribed.body.success) return { text: "Connected, but Instagram did not turn on notifications: {message}. Try connecting again.", vars: { message: subscribed.body.error?.message ?? "?" } };
  await setSetting(env, "connection_error", null);
  return null;
}

export async function disconnect(connection: Connection): Promise<void> {
  await graph(connection.token, `/${connection.accountId}/subscribed_apps`, { method: "DELETE" });
}
