import { parseEvents, readOutcome, sendPublicReply, sendReply } from "./meta";
import { getRule, listRules, matchRule } from "./rules";
import { type Connection, type Env, type SendJob, getSetting, loadConnection, setSetting } from "./store";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Runs before Meta gets its 200. Anything that throws here makes Meta deliver the event again.
export async function receive(env: Env, connection: Connection, payload: unknown): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('last_event_at', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1 WHERE CAST(value AS INTEGER) < ?2",
  ).bind(String(now), now - MINUTE).run();

  const rules = await listRules(env);
  const rows = new Map<string, Record<string, unknown>>();
  for (const event of parseEvents(payload, connection.accountId)) {
    const match = matchRule(rules, event);
    if (!match) continue;
    // Comments: once a day per person and rule. Someone who writes again by DM expects an answer, so there
    // the pause only breaks loops with other bots; "*" would answer every line of a chat, so it waits a day too.
    const pause = event.commentId || match.catchAll ? DAY : MINUTE;
    const { eventId, kind, personId, username, commentId } = event;
    const key = `${match.rule.id} ${personId}`;
    if (!rows.has(key)) rows.set(key, { eventId, kind, personId, username, commentId, ruleId: match.rule.id, since: now - pause });
  }
  if (!rows.size) return;

  // One statement for the whole delivery: Meta can send 1,000 events at once, and D1 limits queries per request.
  const events = JSON.stringify([...rows.values()]);
  await env.DB.prepare(
    `INSERT INTO sends (event_id, rule_id, kind, person_id, username, comment_id, created_at, updated_at)
     SELECT value ->> 'eventId', value ->> 'ruleId', value ->> 'kind', value ->> 'personId', value ->> 'username', value ->> 'commentId', ?2, ?2
     FROM json_each(?1)
     WHERE NOT EXISTS (
       SELECT 1 FROM sends JOIN rules ON rules.id = sends.rule_id
       WHERE sends.rule_id = value ->> 'ruleId' AND sends.person_id = value ->> 'personId' AND sends.status != 'failed'
         AND sends.created_at > value ->> 'since' AND sends.created_at > rules.reset_at
     )
     ON CONFLICT (event_id) DO NOTHING`,
  ).bind(events, now).run();
  // Read back instead of trusting the insert: a redelivered event saved earlier may never have reached the queue.
  const { results } = await env.DB.prepare(
    "SELECT id FROM sends WHERE status = 'queued' AND event_id IN (SELECT value ->> 'eventId' FROM json_each(?))",
  ).bind(events).all<{ id: number }>();
  for (let i = 0; i < results.length; i += 100) {
    await env.SEND_QUEUE.sendBatch(results.slice(i, i + 100).map(({ id }) => ({ body: { sendId: id } })));
  }
}

type Hold = { until: number; strikes: number };

export async function consume(env: Env, batch: MessageBatch<SendJob>): Promise<void> {
  const connection = await loadConnection(env);
  let hold: Hold | null = JSON.parse((await getSetting(env, "hold")) ?? "null");

  // Sent again as a new message, not retried: Queues silently discards a message after 100 retries, and a
  // viral post can wait through more pauses than that.
  const wait = async (job: Message<SendJob>, until: number) => {
    await env.SEND_QUEUE.send(job.body, { delaySeconds: Math.ceil((until - Date.now()) / 1000) });
    job.ack();
  };

  for (const job of batch.messages) {
    if (!connection) {
      const open = await env.DB.prepare("SELECT 1 FROM sends WHERE id = ? AND status IN ('queued', 'waiting')").bind(job.body.sendId).first();
      if (open) await wait(job, Date.now() + 10 * MINUTE);
      else job.ack();
      continue;
    }
    if (hold && hold.until > Date.now()) {
      await wait(job, hold.until);
      continue;
    }
    const outcome = await deliver(env, connection, job.body.sendId);
    if (outcome === "waiting") {
      // ponytail: one pause for everything, although Instagram may still accept people who already have a chat.
      const strikes = (hold?.strikes ?? 0) + 1;
      const delay = Math.min(HOUR, 5 * MINUTE * 2 ** (strikes - 1));
      hold = { until: Date.now() + delay, strikes };
      await setSetting(env, "hold", JSON.stringify(hold));
      await wait(job, hold.until);
      continue;
    }
    if (outcome === "sent" && hold) {
      hold = null;
      await setSetting(env, "hold", null);
    }
    job.ack();
  }
}

async function deliver(env: Env, connection: Connection, sendId: number): Promise<string> {
  const finish = async (status: string, reason: string | null) => {
    await env.DB.prepare("UPDATE sends SET status = ?, reason = ?, updated_at = ? WHERE id = ?").bind(status, reason, Date.now(), sendId).run();
    return status;
  };
  // Read first: if the database fails here, nothing was taken and the job runs again.
  const rule = await env.DB.prepare("SELECT rule_id FROM sends WHERE id = ?").bind(sendId).first<number>("rule_id").then((id) => (id ? getRule(env, id) : null));
  // Taken before sending. If the Worker dies midway the row stays "sending" and is never sent twice.
  const send = await env.DB.prepare(
    "UPDATE sends SET status = 'sending', updated_at = ? WHERE id = ? AND status IN ('queued', 'waiting') RETURNING *",
  ).bind(Date.now(), sendId).first<Record<string, any>>();
  if (!send) return "done";

  if (!rule?.enabled) return finish("failed", "The rule was turned off or deleted before this was sent.");
  if (Date.now() - send.created_at > (send.comment_id ? 3 * DAY : DAY)) return finish("failed", "It waited too long, and Instagram no longer allows this reply.");

  const outcome = readOutcome(await sendReply(connection, rule, { personId: send.person_id, commentId: send.comment_id }));
  await finish(outcome.status, outcome.reason);
  if (outcome.reconnect) await setSetting(env, "connection_error", outcome.reason);

  // Only after a confirmed message, so the public reply never promises something that did not arrive.
  // Instagram does not allow public replies during a live video.
  if (outcome.status === "sent" && send.kind === "comment" && rule.publicReply) {
    const reply = await sendPublicReply(connection, send.comment_id, rule.publicReply);
    await env.DB.prepare("UPDATE sends SET public_reply = ? WHERE id = ?").bind(reply.body.id ? "sent" : "failed", sendId).run();
  }
  return outcome.status;
}

export async function housekeeping(env: Env): Promise<void> {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("UPDATE sends SET status = 'unknown', reason = 'KeyReply was interrupted while sending. It may have arrived.' WHERE status = 'sending' AND updated_at < ?").bind(now - 20 * MINUTE),
    env.DB.prepare("UPDATE sends SET status = 'failed', reason = 'It waited too long to be sent.' WHERE status IN ('queued', 'waiting') AND created_at < ?").bind(now - 4 * DAY),
    env.DB.prepare("DELETE FROM sends WHERE created_at < ?").bind(now - 30 * DAY),
  ]);
  await env.DB.batch([
    // Expired sessions, and the addresses that sign-in limits keep.
    env.DB.prepare("DELETE FROM session WHERE expiresAt < ?").bind(new Date(now).toISOString()),
    env.DB.prepare("DELETE FROM rateLimit WHERE lastRequest < ?").bind(now - DAY),
  ]);
}
