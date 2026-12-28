import type { Env } from "./store";

const DAYS = 30;
const SLOT = 30 * 60_000; // half an hour: fine enough to split days in every time zone

export interface Stats {
  days: { day: string; sent: number }[]; // oldest first, one per day, including days with nothing
  statuses: Record<string, number>;
  rules: { label: string; sent: number }[];
  places: { label: string; sent: number }[];
}
type Count = { key: string | number; total: number };

export const words = (keywords: string[]) => keywords.map((keyword) => (keyword === "*" ? "Anything" : keyword)).join(", ");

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

const PLACES = { comment: "Comments", message: "Direct messages", story: "Story replies", live: "Live comments" };

export async function loadStats(env: Env, timeZone: string, now = Date.now()): Promise<Stats> {
  const since = now - (DAYS + 1) * 24 * 60 * 60_000;
  const query = (sql: string) => env.DB.prepare(sql).bind(since);
  const [slots, statuses, rules, places] = (await env.DB.batch<any>([
    query(`SELECT created_at / ${SLOT} AS key, COUNT(*) AS total FROM sends WHERE status = 'sent' AND created_at > ? GROUP BY 1`),
    query("SELECT status AS key, COUNT(*) AS total FROM sends WHERE created_at > ? GROUP BY 1"),
    query("SELECT rules.keywords AS key, COUNT(*) AS total FROM sends LEFT JOIN rules ON rules.id = sends.rule_id WHERE status = 'sent' AND sends.created_at > ? GROUP BY sends.rule_id ORDER BY total DESC"),
    query("SELECT kind AS key, COUNT(*) AS total FROM sends WHERE status = 'sent' AND created_at > ? GROUP BY 1 ORDER BY total DESC"),
  ])).map((result) => result.results as Count[]);
  const top = rules.map(({ key, total }) => ({ label: key ? words(JSON.parse(String(key))) : "Deleted rules", sent: total }));
  const rest = top.slice(6).reduce((sum, rule) => sum + rule.sent, 0);
  return {
    days: countDays(slots, now, timeZone),
    statuses: Object.fromEntries(statuses.map(({ key, total }) => [key, total])),
    rules: rest ? [...top.slice(0, 6), { label: `${top.length - 6} more`, sent: rest }] : top,
    places: places.map(({ key, total }) => ({ label: PLACES[key as keyof typeof PLACES] ?? String(key), sent: total })),
  };
}
