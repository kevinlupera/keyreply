import { afterEach, expect, setSystemTime, test } from "bun:test";
import worker from "../src/index";
import { comment, restoreFetch, rule, setup } from "./helpers";

afterEach(() => {
  setSystemTime();
  restoreFetch();
});

// A small model of Cloudflare Queues (one consumer, batches of 10, delays, discards after 100 retries) and of an
// Instagram that refuses sends over an hourly limit. Time is simulated.
async function burst(people: number, perHour: number) {
  const t = await setup();
  const start = Date.UTC(2027, 0, 1);
  let now = start;
  const tick = (ms: number) => setSystemTime((now += ms));
  tick(0);
  let jobs: { body: any; at: number; retries: number }[] = [];
  t.env.SEND_QUEUE.send = async (body: any, options?: any) => void jobs.push({ body, at: now + (options?.delaySeconds ?? 0) * 1000, retries: 0 });
  await t.json("/api/rules", "POST", rule());

  const accepted: number[] = [];
  const delivered = new Map<string, number>();
  t.answer = (call) => {
    tick(3000);
    while (accepted[0] < now - 3_600_000) accepted.shift();
    if (accepted.length >= perHour) return { error: { code: 100, error_subcode: 2534001 } };
    accepted.push(now);
    const id = call.body.recipient.comment_id;
    delivered.set(id, (delivered.get(id) ?? 0) + 1);
    return { message_id: "m" };
  };

  for (let i = 0; i < people; i += 100) {
    const entry = Array.from({ length: Math.min(100, people - i) }, (_, k) => comment("guide", { person: `p${i + k}`, id: `c${i + k}` }).entry[0]);
    expect((await t.deliver({ object: "instagram", entry })).status).toBe(200);
  }
  let discarded = 0;
  while (jobs.length) {
    const ready = jobs.filter((job) => job.at <= now).slice(0, 10);
    if (!ready.length) {
      tick(Math.min(...jobs.map((job) => job.at)) - now);
      continue;
    }
    const taken = new Set(ready);
    jobs = jobs.filter((job) => !taken.has(job));
    const messages = ready.map((job) => ({
      body: job.body,
      ack() {},
      retry({ delaySeconds = 0 } = {}) {
        if (job.retries >= 100) discarded++;
        else jobs.push({ ...job, retries: job.retries + 1, at: now + delaySeconds * 1000 });
      },
    }));
    await worker.queue({ messages } as any, t.env);
  }
  const statuses = Object.fromEntries(t.sqlite.query("SELECT status, COUNT(*) AS n FROM sends GROUP BY status").values() as any);
  return { statuses, discarded, repeated: [...delivered.values()].filter((times) => times > 1).length, hours: (now - start) / 3_600_000 };
}

test("5,000 comments at once, 750 an hour: all delivered once", async () => {
  const result = await burst(5000, 750);
  expect(result).toMatchObject({ statuses: { sent: 5000 }, discarded: 0, repeated: 0 });
}, 60_000);

test("5,000 comments at once, 100 an hour: still all delivered once", async () => {
  const result = await burst(5000, 100);
  expect(result).toMatchObject({ statuses: { sent: 5000 }, discarded: 0, repeated: 0 });
}, 60_000);
