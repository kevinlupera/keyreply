import { type IncomingEvent, parseEvents, readOutcome, sendPublicReply, sendReply } from "./meta";
import { getRule, listRules, matchRule } from "./rules";
import { type Connection, type Env, type SendJob, getSetting, loadConnection, setSetting } from "./store";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// Runs before Meta gets its 200. Anything that throws here makes Meta deliver the event again.
export async function receive(env: Env, connection: Connection, payload: Record<string, any>): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('last_event_at', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1 WHERE CAST(value AS INTEGER) < ?2",
  ).bind(String(now), now - MINUTE).run();

  const events = parseEvents(payload, connection.accountId);
  if (!events.length) return;
  const rules = await listRules(env);
  for (const event of events) {
    const match = matchRule(rules, event);
    if (match) await enqueue(env, event, match.rule.id, match.catchAll, now);
  }
}

async function enqueue(env: Env, event: IncomingEvent, ruleId: number, catchAll: boolean, now: number): Promise<void> {
  // Comments: once a day per person and rule. Someone who writes again by DM expects an answer, so there
  // the pause only breaks loops with other bots; "*" would answer every line of a chat, so it waits a day too.
  const pause = event.commentId || catchAll ? DAY : MINUTE;
  const created = await env.DB.prepare(
    `INSERT INTO sends (event_id, rule_id, kind, person_id, username, comment_id, created_at, updated_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7
     WHERE NOT EXISTS (
       SELECT 1 FROM sends JOIN rules ON rules.id = sends.rule_id
       WHERE sends.rule_id = ?2 AND sends.person_id = ?4 AND sends.status != 'failed'
         AND sends.created_at > ?8 AND sends.created_at > rules.reset_at
     )
     ON CONFLICT (event_id) DO NOTHING RETURNING id`,
  ).bind(event.eventId, ruleId, event.kind, event.personId, event.username, event.commentId, now, now - pause).first<number>("id");
  // A redelivered event whose row was saved but never reached the queue gets a second chance.
  const sendId = created ?? (await env.DB.prepare("SELECT id FROM sends WHERE event_id = ? AND status = 'queued'").bind(event.eventId).first<number>("id"));
  if (sendId) await env.SEND_QUEUE.send({ sendId });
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
      job.retry({ delaySeconds: 300 });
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
  // Taken before sending. If the Worker dies midway the row stays "sending" and is never sent twice.
  const send = await env.DB.prepare(
    "UPDATE sends SET status = 'sending', updated_at = ? WHERE id = ? AND status IN ('queued', 'waiting') RETURNING *",
  ).bind(Date.now(), sendId).first<Record<string, any>>();
  if (!send) return "done";

  const rule = send.rule_id && (await getRule(env, send.rule_id));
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
}
