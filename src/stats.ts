import type { Trigger } from "./rules";
import type { Env } from "./store";

const DAYS = 30;
const SLOT = 30 * 60_000; // half an hour: fine enough to split days in every time zone

export interface Stats {
  days: { day: string; sent: number }[]; // oldest first, one per day, including days with nothing
  statuses: Record<string, number>;
  rules: { keywords: string[] | null; more?: number; sent: number }[]; // null: the rule was deleted
  places: { place: Trigger | "live"; sent: number }[];
}
type Count = { key: string | number; total: number };

// Days as the owner lives them, not UTC days.
export function countDays(slots: Count[], now: number, timeZone: string): Stats["days"] {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const [year, month, day] = format.format(now).split("-").map(Number);
  const days = new Map<string, number>();
  for (let back = DAYS - 1; back >= 0; back--) days.set(new Date(Date.UTC(year, month - 1, day - back)).toISOString().slice(0, 10), 0);
  for (const { key, total } of slots) {
    const name = format.format(Number(key) * SLOT);
    if (days.has(name)) days.set(name, days.get(name)! + total);
  }
  return [...days].map(([name, sent]) => ({ day: name, sent }));
}

// What one rule did. Old rows are deleted after 30 days, so this always covers the last 30.
export interface RuleNumbers { sent: number; people: number; tapped: number; linked: number; clicked: number; failed: number }
export async function ruleNumbers(env: Env, ruleId: number): Promise<RuleNumbers> {
  return (await env.DB.prepare(
    `SELECT COUNT(CASE WHEN status = 'sent' THEN 1 END) AS sent, COUNT(DISTINCT CASE WHEN status = 'sent' THEN person_id END) AS people,
       COUNT(DISTINCT CASE WHEN kind = 'tap' THEN person_id END) AS tapped,
       COUNT(DISTINCT CASE WHEN status = 'sent' AND clicked_at IS NOT NULL THEN person_id END) AS linked,
       COUNT(DISTINCT CASE WHEN status = 'sent' AND clicked_at > 0 THEN person_id END) AS clicked,
       COUNT(CASE WHEN status = 'failed' THEN 1 END) AS failed
     FROM sends WHERE rule_id = ?`,
  ).bind(ruleId).first<RuleNumbers>())!;
}

export async function loadStats(env: Env, timeZone: string, now = Date.now()): Promise<Stats> {
  const since = now - (DAYS + 1) * 24 * 60 * 60_000;
  const query = (sql: string) => env.DB.prepare(sql).bind(since);
  const [slots, statuses, rules, places] = (await env.DB.batch<any>([
    query(`SELECT created_at / ${SLOT} AS key, COUNT(*) AS total FROM sends WHERE status = 'sent' AND created_at > ? GROUP BY 1`),
    query("SELECT status AS key, COUNT(*) AS total FROM sends WHERE created_at > ? GROUP BY 1"),
    query("SELECT rules.keywords AS key, COUNT(*) AS total FROM sends LEFT JOIN rules ON rules.id = sends.rule_id WHERE status = 'sent' AND sends.created_at > ? GROUP BY sends.rule_id ORDER BY total DESC"),
    // Only where conversations start: later steps of a flow are not people writing.
    query("SELECT kind AS key, COUNT(*) AS total FROM sends WHERE status = 'sent' AND via IS NULL AND created_at > ? GROUP BY 1 ORDER BY total DESC"),
  ])).map((result) => result.results as Count[]);
  const top: Stats["rules"] = rules.map(({ key, total }) => ({ keywords: key ? JSON.parse(String(key)) : null, sent: total }));
  const rest = top.slice(6).reduce((sum, rule) => sum + rule.sent, 0);
  return {
    days: countDays(slots, now, timeZone),
    statuses: Object.fromEntries(statuses.map(({ key, total }) => [key, total])),
    rules: rest ? [...top.slice(0, 6), { keywords: null, more: top.length - 6, sent: rest }] : top,
    places: places.map(({ key, total }) => ({ place: key as Trigger | "live", sent: total })),
  };
}
