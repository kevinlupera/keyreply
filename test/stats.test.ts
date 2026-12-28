import { afterEach, beforeEach, expect, test } from "bun:test";
import { countDays, loadStats, ruleNumbers } from "../src/stats";
import { restoreFetch, rule, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => void (t = await setup()));
afterEach(restoreFetch);
const NOW = Date.UTC(2026, 11, 28, 15);
const add = (hoursAgo: number, extra: Record<string, unknown> = {}) => {
  const row = { event_id: crypto.randomUUID(), rule_id: 1, kind: "comment", person_id: "p", status: "sent", created_at: NOW - hoursAgo * 3_600_000, updated_at: 0, ...extra };
  t.sqlite.query(`INSERT INTO sends (${Object.keys(row).join()}) VALUES (${Object.keys(row).map(() => "?").join()})`).run(...(Object.values(row) as any[]));
};

test("days follow the owner's clock, and quiet days count as zero", () => {
  const at = Date.UTC(2026, 11, 28, 2) / 1_800_000; // 21:00 on the 27th in Guayaquil
  const last = (zone: string) => countDays([{ key: at, total: 3 }], NOW, zone).slice(-2);
  expect(last("America/Guayaquil")).toEqual([{ day: "2026-12-27", sent: 3 }, { day: "2026-12-28", sent: 0 }]);
  expect(last("UTC")).toEqual([{ day: "2026-12-27", sent: 0 }, { day: "2026-12-28", sent: 3 }]);
  expect(countDays([], NOW, "UTC")).toHaveLength(30);
  // Across a clock change every day still appears once.
  const spring = countDays([], Date.UTC(2027, 2, 20, 12), "America/New_York").map((entry) => entry.day);
  expect(new Set(spring).size).toBe(30);
});
test("counts by result, rule and place; only sent replies are charted", async () => {
  await t.json("/api/rules", "POST", rule({ keywords: "guide, info" }));
  add(1); add(2, { kind: "story" }); add(3, { status: "failed" }); add(4, { rule_id: null }); add(24 * 40);
  const stats = await loadStats(t.env, "UTC", NOW);
  expect(stats.days.reduce((sum, day) => sum + day.sent, 0)).toBe(3);
  expect(stats.statuses).toEqual({ sent: 3, failed: 1 });
  expect(stats.rules).toEqual([{ keywords: ["guide", "info"], sent: 2 }, { keywords: null, sent: 1 }]);
  expect(stats.places).toEqual([{ place: "comment", sent: 2 }, { place: "story", sent: 1 }]);
});
test("many rules fold into one last bar", async () => {
  for (let id = 1; id <= 9; id++) {
    await t.json("/api/rules", "POST", rule({ keywords: `word${id}` }));
    add(1, { rule_id: id });
  }
  const { rules } = await loadStats(t.env, "UTC", NOW);
  expect(rules).toHaveLength(7);
  expect(rules.at(-1)).toEqual({ keywords: null, more: 3, sent: 3 });
});
test("the page shows the charts with a table, and none when there is nothing", async () => {
  expect(await (await t.admin("/activity")).text()).not.toContain("<svg");
  await t.json("/api/rules", "POST", rule({ keywords: "<b>x</b>" }));
  add(0, { created_at: Date.now() });
  const page = await (await t.admin("/activity")).text();
  expect(page).toContain("See the numbers");
  expect(page).not.toContain("<b>x</b>");
  expect(page).not.toContain("style="); // the page's own security policy blocks inline styles
});
test("one rule's numbers count each person once and leave other rules out", async () => {
  await t.json("/api/rules", "POST", rule());
  await t.json("/api/rules", "POST", rule({ keywords: "other" }));
  add(1, { person_id: "a" }); add(2, { person_id: "a" }); add(3, { person_id: "b" }); add(4, { person_id: "c", status: "failed" });
  add(1, { person_id: "a", kind: "tap", via: "ask:yes" }); add(1, { person_id: "a", kind: "tap", via: "more:yes", status: "scheduled" });
  add(1, { person_id: "z", rule_id: 2 });
  expect(await ruleNumbers(t.env, 1)).toEqual({ sent: 4, people: 2, tapped: 1, linked: 0, clicked: 0, failed: 1 });
  expect(await ruleNumbers(t.env, 99)).toEqual({ sent: 0, people: 0, tapped: 0, linked: 0, clicked: 0, failed: 0 });
});
test("a rule's page shows its numbers only once there are some", async () => {
  await t.json("/api/rules", "POST", rule());
  const page = async () => (await t.admin("/rules/1")).text();
  expect(await page()).not.toContain('class="numbers"');
  add(1, { person_id: "a" }); add(2, { person_id: "a" });
  expect(await page()).toContain("<dt>Messages sent</dt><dd>2</dd>");
  expect(await page()).toContain("<dt>People</dt><dd>1</dd>");
  expect(await (await t.admin("/rules/new")).text()).not.toContain('class="numbers"');
});
