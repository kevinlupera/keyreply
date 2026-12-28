import type { Text } from "./i18n";
import type { Env } from "./store";

// How long someone stays in the list after they last wrote a keyword or tapped a button.
export const KEEP_CONTACTS = 365 * 24 * 60 * 60_000;
export const PAGE_SIZE = 50;
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 30;

export interface Contact { personId: string; username: string | null; firstSeenAt: number; lastSeenAt: number; tags: string[] }
export interface Filter { tag: string; search: string }

// One statement for the whole delivery, for the same reason as the sends.
export async function saveContacts(env: Env, people: { personId: unknown; username: unknown }[], now: number): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO contacts (person_id, username, first_seen_at, last_seen_at)
     SELECT value ->> 'personId', value ->> 'username', ?2, ?2 FROM json_each(?1) WHERE true
     ON CONFLICT (person_id) DO UPDATE SET username = COALESCE(excluded.username, username), last_seen_at = excluded.last_seen_at`,
  ).bind(JSON.stringify(people), now).run();
}

export async function touchContact(env: Env, personId: string, now: number): Promise<void> {
  await env.DB.prepare("UPDATE contacts SET last_seen_at = ? WHERE person_id = ?").bind(now, personId).run();
}

// Tags are lower case, so "VIP" and "vip" are one.
const cleanTag = (tag: string) => tag.trim().replace(/\s+/g, " ").toLowerCase();

// Several at once, separated by commas. Returns what is wrong, if anything; then nothing was saved.
export async function addTags(env: Env, personId: string, input: string): Promise<Text | null> {
  const tags = [...new Set(input.split(",").map(cleanTag).filter(Boolean))];
  if (!tags.length) return "Write a tag.";
  if (tags.some((tag) => tag.length > MAX_TAG_LENGTH)) return "Keep each tag under 30 characters.";
  const current = (await getContact(env, personId))?.tags ?? [];
  if (new Set([...current, ...tags]).size > MAX_TAGS) return "A contact can have up to 20 tags.";
  await env.DB.prepare(
    "INSERT OR IGNORE INTO contact_tags (person_id, tag) SELECT ?1, value FROM json_each(?2) WHERE EXISTS (SELECT 1 FROM contacts WHERE person_id = ?1)",
  ).bind(personId, JSON.stringify(tags)).run();
  return null;
}

export async function removeTag(env: Env, personId: string, tag: string): Promise<void> {
  await env.DB.prepare("DELETE FROM contact_tags WHERE person_id = ? AND tag = ?").bind(personId, tag).run();
}

// The person's activity stays as anonymous rows: the statistics still add up, and an event that Instagram
// delivers twice is still recognised, so nothing is sent again.
export async function deleteContact(env: Env, personId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE sends SET person_id = '', username = NULL, comment_id = NULL,
         reason = IIF(status IN ('queued', 'waiting', 'scheduled'), ?2, reason),
         status = IIF(status IN ('queued', 'waiting', 'scheduled'), 'stopped', status)
       WHERE person_id = ?1`,
    ).bind(personId, "The contact was deleted." satisfies Text),
    env.DB.prepare("DELETE FROM contact_tags WHERE person_id = ?").bind(personId),
    env.DB.prepare("DELETE FROM contacts WHERE person_id = ?").bind(personId),
  ]);
}

// A tag holds no commas, so they can separate the list.
const SELECT = `SELECT person_id AS personId, username, first_seen_at AS firstSeenAt, last_seen_at AS lastSeenAt,
  (SELECT GROUP_CONCAT(tag) FROM contact_tags WHERE contact_tags.person_id = contacts.person_id) AS tags FROM contacts`;
const WHERE = `WHERE (?1 = '' OR EXISTS (SELECT 1 FROM contact_tags WHERE contact_tags.person_id = contacts.person_id AND tag = ?1))
  AND (?2 = '' OR INSTR(LOWER(COALESCE(username, '')), ?2) > 0)`;
const bound = ({ tag, search }: Filter) => [cleanTag(tag), search.trim().replace(/^@/, "").toLowerCase()];
const read = (row: Record<string, any>): Contact => ({ ...(row as Contact), tags: row.tags ? String(row.tags).split(",").sort() : [] });

export async function getContact(env: Env, personId: string): Promise<Contact | null> {
  const row = await env.DB.prepare(`${SELECT} WHERE person_id = ?`).bind(personId).first<Record<string, any>>();
  return row ? read(row) : null;
}

export async function listContacts(env: Env, filter: Filter, page: number): Promise<{ contacts: Contact[]; total: number }> {
  const total = await env.DB.prepare(`SELECT COUNT(*) AS total FROM contacts ${WHERE}`).bind(...bound(filter)).first<number>("total");
  const { results } = await env.DB.prepare(`${SELECT} ${WHERE} ORDER BY last_seen_at DESC, person_id LIMIT ?3 OFFSET ?4`)
    .bind(...bound(filter), PAGE_SIZE, (page - 1) * PAGE_SIZE).all<Record<string, any>>();
  return { contacts: results.map(read), total: total ?? 0 };
}

export async function allContacts(env: Env, filter: Filter): Promise<Contact[]> {
  const { results } = await env.DB.prepare(`${SELECT} ${WHERE} ORDER BY last_seen_at DESC, person_id`).bind(...bound(filter)).all<Record<string, any>>();
  return results.map(read);
}

export async function listTags(env: Env): Promise<{ tag: string; total: number }[]> {
  return (await env.DB.prepare("SELECT tag, COUNT(*) AS total FROM contact_tags GROUP BY tag ORDER BY tag").all<{ tag: string; total: number }>()).results;
}

// Spreadsheets run a cell that starts like a formula, so those get an apostrophe in front.
const cell = (value: string) => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

// The mark at the start makes Excel read accents and emoji correctly.
export const toCsv = (header: string[], contacts: Contact[]): string =>
  "\uFEFF" + [header, ...contacts.map(({ username, personId, tags, firstSeenAt, lastSeenAt }) =>
    [username ?? "", personId, tags.join("; "), new Date(firstSeenAt).toISOString(), new Date(lastSeenAt).toISOString()])]
    .map((row) => row.map(cell).join(",") + "\r\n").join("");
