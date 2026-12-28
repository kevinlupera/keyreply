import { decrypt, encrypt } from "./crypto";

export interface Env {
  DB: D1Database;
  SEND_QUEUE: Queue<SendJob>;
  API_LIMIT: RateLimit;
  ADMIN_PASSWORD: string;
  ENCRYPTION_KEY: string;
}
export type SendJob = { sendId: number };

export interface Connection {
  appId: string;
  accountId: string;
  username: string;
  contactEmail: string;
  appSecret: string;
  token: string;
}

export async function getSetting(env: Env, key: string): Promise<string | null> {
  return env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<string>("value");
}

export async function setSetting(env: Env, key: string, value: string | null): Promise<void> {
  const statement = value === null
    ? env.DB.prepare("DELETE FROM settings WHERE key = ?").bind(key)
    : env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(key, value);
  await statement.run();
}

export async function saveConnection(env: Env, { appSecret, token, ...open }: Connection): Promise<void> {
  const secrets = await encrypt(env.ENCRYPTION_KEY, JSON.stringify({ appSecret, token }));
  await setSetting(env, "connection", JSON.stringify({ ...open, secrets }));
}

export async function loadConnection(env: Env): Promise<Connection | null> {
  const saved = await getSetting(env, "connection");
  if (!saved) return null;
  const { secrets, ...open } = JSON.parse(saved);
  try {
    return { ...open, ...JSON.parse(await decrypt(env.ENCRYPTION_KEY, secrets)) };
  } catch {
    console.error("The saved connection cannot be read. Was ENCRYPTION_KEY changed? Connect Instagram again.");
    return null;
  }
}

// Stable, so the values shown in Setup keep working if someone pastes them into Meta by hand.
export async function verifyToken(env: Env): Promise<string> {
  await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('verify_token', ?)").bind(crypto.randomUUID()).run();
  return (await getSetting(env, "verify_token"))!;
}
