import type { Message, Text } from "./i18n";
import type { Incoming } from "./rules";
import { type Connection, type Env, saveConnection, setSetting, verifyToken } from "./store";

type Json = Record<string, any>;
export type Result = { status: number; body: Json };

const GRAPH = "https://graph.facebook.com/v27.0";
const FIELDS = ["comments", "live_comments", "messages", "messaging_postbacks"];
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

// A button opens a link, or comes back to us as a tap that carries its payload.
export type Content = { text: string; buttons: { title: string; url?: string; payload?: string }[] };

export function sendReply(connection: Connection, { text, buttons }: Content, to: { personId: string; commentId: string | null }): Promise<Result> {
  const message = buttons.length
    ? { attachment: { type: "template", payload: { template_type: "button", text, buttons: buttons.map(({ title, url, payload }) => (url ? { type: "web_url", url, title } : { type: "postback", title, payload })) } } }
    : { text };
  const recipient = to.commentId ? { comment_id: to.commentId } : { id: to.personId };
  return graph(connection.token, `/${connection.accountId}/messages`, { method: "POST", body: { recipient, message } });
}

// Everyone who wrote anything, photos and stickers included, and when.
export function parseWriters(payload: unknown, accountId: string): { personId: string; at: number }[] {
  return list(object(payload).entry).filter((entry) => String(entry.id) === accountId).flatMap((entry) => list(entry.messaging))
    .filter(({ sender, message }) => object(message).mid && !message.is_echo && sender?.id && String(sender.id) !== accountId)
    .map(({ sender, timestamp }) => ({ personId: String(sender.id), at: Number(timestamp) || Date.now() }));
}

export interface Tap { sendId: number; exit: string; personId: string }
// A tapped button comes back with the payload it was sent with: "f:<send id>:<button id>".
export function parseTaps(payload: unknown, accountId: string): Tap[] {
  return list(object(payload).entry).filter((entry) => String(entry.id) === accountId).flatMap((entry) => list(entry.messaging)).flatMap(({ sender, postback }) => {
    const [, sendId, exit] = String(object(postback).payload ?? "").match(/^f:(\d{1,15}):([\w-]{1,20})$/) ?? [];
    return sendId && sender?.id ? [{ sendId: Number(sendId), exit, personId: String(sender.id) }] : [];
  });
}

// The answer a condition takes. "limited" means ask again later. When Instagram does not say, the answer is "no",
// with the reason to show in Activity.
export async function readFollow(connection: Connection, personId: string): Promise<"limited" | { exit: "yes" | "no"; note: string | null }> {
  const { status, body } = await graph(connection.token, `/${personId}`, { query: { fields: "is_user_follow_business" } });
  const follows = body.is_user_follow_business;
  if (typeof follows === "boolean") return { exit: follows ? "yes" : "no", note: null };
  const code = body.error?.code;
  if (LIMIT_CODES.includes(code)) return "limited";
  // 230: they have only commented so far.
  const note = code === 230
    ? reason("Instagram only says if they follow you after they write or tap a button, so they took the No path.")
    : `Instagram did not say if they follow you (code ${code ?? status}), so they took the No path.`;
  return { exit: "no", note };
}

export function sendPublicReply(connection: Connection, commentId: string, message: string): Promise<Result> {
  return graph(connection.token, `/${commentId}/replies`, { method: "POST", body: { message } });
}

const reason = (text: Text): string => text;
export const TOKEN_REJECTED = reason("Instagram rejected the access token.");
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
  if (code === 190) return { status: "failed", reason: TOKEN_REJECTED, reconnect: true };
  return { status: "failed", reason: `Instagram said: ${String(message ?? "unknown error").slice(0, 200)} (code ${code})` };
}

// Reads the account, to learn about a rejected token before a reply fails. null means Instagram gave no clear
// answer (no network, a server error, a limit), which says nothing about the token.
export async function tokenAccepted({ accountId, token }: Connection): Promise<boolean | null> {
  const { status, body } = await graph(token, `/${accountId}`, { query: { fields: "id" } });
  if (status === 200 && body.id) return true;
  return status < 500 && body.error?.code === 190 && !body.error.is_transient ? false : null;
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

  const connection = { appId: app.body.id, accountId: accounts[0].id, username: accounts[0].username, contactEmail, appSecret, token };
  const problem = await subscribe(env, origin, connection);
  if (problem) return problem;
  await saveConnection(env, connection);
  await setSetting(env, "connection_error", null);
  return null;
}

// Points Instagram at this Worker and turns on notifications, button taps included. Safe to repeat.
export async function subscribe(env: Env, origin: string, connection: Connection): Promise<Message | null> {
  // Instagram calls GET /webhook while this request runs, so the verify token must exist first.
  const webhook = await graph(`${connection.appId}|${connection.appSecret}`, `/${connection.appId}/subscriptions`, {
    method: "POST",
    body: { object: "instagram", callback_url: `${origin}/webhook`, verify_token: await verifyToken(env), fields: FIELDS.join(",") },
  });
  if (!webhook.body.success) return { text: "Instagram could not reach this address: {message}. If you just deployed, wait a minute and try again.", vars: { message: webhook.body.error?.message ?? "?" } };
  const account = await graph(connection.token, `/${connection.accountId}/subscribed_apps`, { method: "POST", body: { subscribed_fields: FIELDS } });
  if (!account.body.success) return { text: "Instagram did not turn on notifications: {message}. Try again in a minute.", vars: { message: account.body.error?.message ?? "?" } };
  await setSetting(env, "taps", "on");
  return null;
}

export async function disconnect(connection: Connection): Promise<void> {
  await graph(connection.token, `/${connection.accountId}/subscribed_apps`, { method: "DELETE" });
}
