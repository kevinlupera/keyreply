import { KEEP_CONTACTS, saveContacts, touchContact } from "./contacts";
import { continuesAlone, nextStop } from "./flow";
import type { Text } from "./i18n";
import { countLinks } from "./links";
import { type Content, TOKEN_REJECTED, type Tap, parseEvents, parseTaps, parseWriters, readFollow, readOutcome, sendPublicReply, sendReply, tokenAccepted } from "./meta";
import { type Rule, getRule, listRules, matchRule } from "./rules";
import { type Connection, type Env, type SendJob, getSetting, loadConnection, setSetting } from "./store";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Send = Record<string, any>;

// Runs before Meta gets its 200. Anything that throws here makes Meta deliver the event again.
export async function receive(env: Env, connection: Connection, payload: unknown): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('last_event_at', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1 WHERE CAST(value AS INTEGER) < ?2",
  ).bind(String(now), now - MINUTE).run();

  for (const tap of parseTaps(payload, connection.accountId)) await receiveTap(env, tap, now);

  const incoming = parseEvents(payload, connection.accountId);
  const writers = parseWriters(payload, connection.accountId);
  // They are talking to a person now: an automatic follow-up in the middle would be out of place. Only what was
  // planned before they wrote: Instagram can deliver an old message again, even the one that started the flow.
  if (writers.length) {
    await env.DB.prepare(
      `UPDATE sends SET status = 'stopped', reason = ?1, updated_at = ?2 WHERE (status = 'scheduled' OR (status = 'waiting' AND due_at IS NOT NULL))
       AND created_at < (SELECT MAX(value ->> 'at') FROM json_each(?3) WHERE value ->> 'personId' = person_id)`,
    ).bind("The person wrote something else, so the flow stopped here." satisfies Text, now, JSON.stringify(writers)).run();
  }

  const rules = await listRules(env);
  const rows = new Map<string, Record<string, unknown>>();
  for (const event of incoming) {
    const match = matchRule(rules, event);
    if (!match) continue;
    const first = match.rule.flow && nextStop(match.rule.flow, "start", "next");
    if (match.rule.flow && !first) continue;
    // Comments: once a day per person and rule. Someone who writes again by DM expects an answer, so there
    // the pause only breaks loops with other bots; "*" would answer every line of a chat, so it waits a day too.
    const pause = event.commentId || match.catchAll ? DAY : MINUTE;
    const { eventId, kind, personId, username, commentId } = event;
    const key = `${match.rule.id} ${personId}`;
    if (!rows.has(key)) {
      rows.set(key, {
        eventId, kind, personId, username, commentId, ruleId: match.rule.id, since: now - pause,
        node: first?.node ?? null, dueAt: first?.hours ? now + first.hours * HOUR : null,
        windowAt: commentId ? null : now, // a comment does not open Instagram's 24 hours
      });
    }
  }
  if (!rows.size) return;

  // One statement for the whole delivery: Meta can send 1,000 events at once, and D1 limits queries per request.
  const events = JSON.stringify([...rows.values()]);
  await env.DB.prepare(
    `INSERT INTO sends (event_id, rule_id, kind, person_id, username, comment_id, node, due_at, window_at, status, created_at, updated_at)
     SELECT value ->> 'eventId', value ->> 'ruleId', value ->> 'kind', value ->> 'personId', value ->> 'username', value ->> 'commentId',
       value ->> 'node', value ->> 'dueAt', value ->> 'windowAt', IIF(value ->> 'dueAt' IS NULL, 'queued', 'scheduled'), ?2, ?2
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
    "SELECT id, due_at FROM sends WHERE status IN ('queued', 'scheduled') AND event_id IN (SELECT value ->> 'eventId' FROM json_each(?))",
  ).bind(events).all<{ id: number; due_at: number | null }>();
  await enqueue(env, results);
  // After the replies are queued: if this fails, Meta delivers again and nothing is lost.
  await saveContacts(env, [...rows.values()].map(({ personId, username }) => ({ personId, username })), now);
}

// A day is the longest delay Queues accepts. A job that comes back early is simply put back.
const secondsUntil = (time: number | null) => Math.min(86_400, Math.max(0, Math.ceil(((time ?? 0) - Date.now()) / 1000)));

async function enqueue(env: Env, rows: { id: number; due_at: number | null }[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 100) {
    await env.SEND_QUEUE.sendBatch(rows.slice(i, i + 100).map(({ id, due_at }) => ({ body: { sendId: id }, delaySeconds: secondsUntil(due_at) })));
  }
}

async function receiveTap(env: Env, tap: Tap, now: number): Promise<void> {
  const from = await env.DB.prepare("SELECT * FROM sends WHERE id = ? AND person_id = ?").bind(tap.sendId, tap.personId).first<Send>();
  const rule = from?.rule_id ? await getRule(env, from.rule_id) : null;
  if (!from?.node || !rule?.enabled) return;
  await follow(env, rule, from, tap.exit, "tap", now);
  await touchContact(env, tap.personId, now);
}

// Saves and queues what comes after a step. The event id names the step's row and the exit, so doing
// it again, after a second tap or an interrupted run, never sends it twice.
async function follow(env: Env, rule: Rule, from: Send, exit: string, kind: "tap" | "flow", windowAt: number | null): Promise<void> {
  const next = rule.flow && nextStop(rule.flow, from.node, exit);
  if (!next) return;
  const now = Date.now();
  const eventId = `flow:${from.id}:${exit}`;
  const dueAt = next.hours ? now + next.hours * HOUR : null;
  await env.DB.prepare(
    `INSERT OR IGNORE INTO sends (event_id, rule_id, kind, person_id, username, node, via, due_at, window_at, status, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)`,
  ).bind(eventId, rule.id, kind, from.person_id, from.username, next.node, `${from.node}:${exit}`, dueAt, windowAt, dueAt ? "scheduled" : "queued", now).run();
  const saved = await env.DB.prepare("SELECT id, due_at FROM sends WHERE event_id = ? AND status IN ('queued', 'scheduled')").bind(eventId).first<{ id: number; due_at: number | null }>();
  if (saved) await enqueue(env, [saved]);
}

type Hold = { until: number; strikes: number };

export async function consume(env: Env, batch: MessageBatch<SendJob>): Promise<void> {
  const connection = await loadConnection(env);
  let hold: Hold | null = JSON.parse((await getSetting(env, "hold")) ?? "null");

  // Sent again as a new message, not retried: Queues silently discards a message after 100 retries, and a
  // viral post can wait through more pauses than that.
  const wait = async (job: Message<SendJob>, until: number) => {
    await env.SEND_QUEUE.send(job.body, { delaySeconds: secondsUntil(until) });
    job.ack();
  };

  for (const job of batch.messages) {
    if (!connection) {
      const open = await env.DB.prepare("SELECT 1 FROM sends WHERE id = ? AND status IN ('queued', 'waiting', 'scheduled')").bind(job.body.sendId).first();
      if (open) await wait(job, Date.now() + 10 * MINUTE);
      else job.ack();
      continue;
    }
    if (hold && hold.until > Date.now()) {
      await wait(job, hold.until);
      continue;
    }
    const outcome = await deliver(env, connection, job.body.sendId);
    if (typeof outcome === "number") {
      await wait(job, outcome); // came before its time
      continue;
    }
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

function contentOf(rule: Rule, send: Send): Content | null {
  if (!rule.flow) return send.node ? null : { text: rule.message, buttons: rule.buttonUrl ? [{ title: rule.buttonTitle!, url: rule.buttonUrl }] : [] };
  const step = rule.flow.nodes[send.node];
  if (step?.type !== "message") return null;
  return { text: step.text, buttons: step.buttons.map(({ id, label, url }) => (url ? { title: label, url } : { title: label, payload: `f:${send.id}:${id}` })) };
}

// Returns how it went, or the time to come back if it is a step that is not due yet.
async function deliver(env: Env, connection: Connection, sendId: number): Promise<string | number> {
  const finish = async (status: string, reason: string | null) => {
    await env.DB.prepare("UPDATE sends SET status = ?, reason = ?, updated_at = ? WHERE id = ?").bind(status, reason, Date.now(), sendId).run();
    return status;
  };
  const fail = (reason: Text) => finish("failed", reason);

  // Read first: if the database fails here, nothing was taken and the job runs again.
  const send = await env.DB.prepare("SELECT * FROM sends WHERE id = ?").bind(sendId).first<Send>();
  if (!send) return "done";
  const rule = send.rule_id ? await getRule(env, send.rule_id) : null;
  if (send.status === "sent") {
    // Sent, but the run may have stopped before the next step was saved. Following again changes nothing if it was.
    if (rule) await advance(env, rule, send);
    return "done";
  }
  if (send.status === "scheduled" && send.due_at > Date.now() + 2000) return send.due_at;

  // Taken before sending. If the Worker dies midway the row stays "sending" and is never sent twice.
  const taken = await env.DB.prepare(
    "UPDATE sends SET status = 'sending', updated_at = ? WHERE id = ? AND status IN ('queued', 'waiting', 'scheduled') RETURNING id",
  ).bind(Date.now(), sendId).first();
  if (!taken) return "done";

  // Deleted while this was being sent, and then put back to wait.
  if (!send.person_id) return finish("stopped", "The contact was deleted." satisfies Text);
  if (!rule?.enabled) return fail("The rule was turned off or deleted before this was sent.");
  if (send.window_at && Date.now() - send.window_at > DAY) return fail("More than 24 hours passed since their last reply, and Instagram no longer allows this.");
  if (Date.now() - (send.due_at ?? send.created_at) > (send.comment_id ? 3 * DAY : DAY)) return fail("It waited too long, and Instagram no longer allows this reply.");

  // Conditions are answered now, not when the row was saved, so a wait before one counts. The row moves on to what
  // the answer leads to: it is still one row for one message. Only a scheduled row carries a note from before.
  let note: string | null = send.status === "scheduled" ? send.reason : null;
  while (rule.flow?.nodes[send.node]?.type === "follows") {
    const follow = await readFollow(connection, send.person_id);
    if (follow === "limited") return finish("waiting", "Instagram asked to slow down. KeyReply will try again." satisfies Text);
    note = follow.note;
    const next = nextStop(rule.flow, send.node, follow.exit);
    if (!next) return fail("The flow changed before this step.");
    send.node = next.node;
    const dueAt = next.hours ? Date.now() + next.hours * HOUR : null;
    await env.DB.prepare("UPDATE sends SET node = ?, due_at = COALESCE(?, due_at), status = ?, reason = ?, updated_at = ? WHERE id = ?")
      .bind(send.node, dueAt, dueAt ? "scheduled" : "sending", dueAt ? note : null, Date.now(), sendId).run();
    if (dueAt) return dueAt;
  }
  const content = contentOf(rule, send);
  if (!content) return fail("The flow changed before this step.");

  await countLinks(env, send, content);
  const outcome = readOutcome(await sendReply(connection, content, { personId: send.person_id, commentId: send.comment_id }));
  await finish(outcome.status, outcome.reason ?? note);
  if (outcome.reconnect) await setSetting(env, "connection_error", outcome.reason);
  if (outcome.status !== "sent") return outcome.status;

  // Only after a confirmed message, so the public reply never promises something that did not arrive.
  // Instagram does not allow public replies during a live video.
  if (send.kind === "comment" && rule.publicReply) {
    const reply = await sendPublicReply(connection, send.comment_id, rule.publicReply);
    await env.DB.prepare("UPDATE sends SET public_reply = ? WHERE id = ?").bind(reply.body.id ? "sent" : "failed", sendId).run();
  }
  await advance(env, rule, send);
  return outcome.status;
}

// A message with buttons waits for a tap. Any other goes on by itself.
async function advance(env: Env, rule: Rule, send: Send): Promise<void> {
  const step = rule.enabled && rule.flow?.nodes[send.node];
  // No person: their contact was deleted.
  if (send.person_id && step && continuesAlone(step)) await follow(env, rule, send, "next", "flow", send.window_at);
}

// So the panel says the token stopped working before someone is left without an answer. A token that works
// again also takes the warning down.
async function checkConnection(env: Env): Promise<void> {
  const connection = await loadConnection(env);
  if (!connection) return;
  const accepted = await tokenAccepted(connection);
  if (accepted !== null) await setSetting(env, "connection_error", accepted ? null : TOKEN_REJECTED);
}

export async function housekeeping(env: Env): Promise<void> {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("UPDATE sends SET status = 'unknown', reason = 'KeyReply was interrupted while sending. It may have arrived.' WHERE status = 'sending' AND updated_at < ?").bind(now - 20 * MINUTE),
    env.DB.prepare("UPDATE sends SET status = 'failed', reason = 'It waited too long to be sent.' WHERE status IN ('queued', 'waiting', 'scheduled') AND COALESCE(due_at, created_at) < ?").bind(now - 4 * DAY),
    env.DB.prepare("DELETE FROM sends WHERE created_at < ?").bind(now - 30 * DAY),
  ]);
  // Steps whose time came and went without the queue bringing them back.
  const { results } = await env.DB.prepare("SELECT id, due_at FROM sends WHERE status = 'scheduled' AND due_at < ? LIMIT 1000").bind(now - 10 * MINUTE).all<{ id: number; due_at: number }>();
  await enqueue(env, results);
  await env.DB.batch([
    // Expired sessions, and the addresses that sign-in limits keep.
    env.DB.prepare("DELETE FROM session WHERE expiresAt < ?").bind(new Date(now).toISOString()),
    env.DB.prepare("DELETE FROM rateLimit WHERE lastRequest < ?").bind(now - DAY),
    env.DB.prepare("DELETE FROM contacts WHERE last_seen_at < ?").bind(now - KEEP_CONTACTS), // their tags go with them
  ]);
  await checkConnection(env);
}
