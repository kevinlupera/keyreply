import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { cleanFlow, flowError } from "../src/flow";
import { problems } from "../public/flow-model.js";
import worker from "../src/index";
import { ACCOUNT, comment, message, restoreFetch, rule, setup, tap } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
let now: number;
const later = (hours: number) => setSystemTime((now += hours * 3_600_000));
beforeEach(async () => {
  now = Date.UTC(2027, 0, 1);
  setSystemTime(now);
  t = await setup();
});
afterEach(() => {
  setSystemTime();
  restoreFetch();
});

const say = (text: string, buttons: any[] = []) => ({ type: "message", text, buttons });
const coffee = {
  nodes: {
    ask: say("Which one?", [{ id: "v60", label: "V60" }, { id: "press", label: "Press" }]),
    v60: say("V60 guide", [{ id: "l", label: "Open", url: "https://x.co/v60" }]),
    press: say("Press guide"),
    rest: { type: "wait", hours: 2 },
    after: say("Did it help?"),
  },
  wires: { "start:next": "ask", "ask:v60": "v60", "ask:press": "press", "v60:next": "rest", "rest:next": "after" },
};
const add = async (flow: any = coffee, extra = {}) => ((await (await t.json("/api/rules", "POST", rule({ message: undefined, flow, ...extra }))).json()) as any).id;
const texts = () => t.calls.filter((call) => call.path.endsWith("/messages")).map((call) => call.body.message.text ?? call.body.message.attachment.payload.text);
const row = (node: string) => t.sends().find((send) => send.node === node);

describe("running", () => {
  test("comment, buttons, tap, answer, wait, follow-up", async () => {
    await add(coffee, { publicReply: "Check your DMs" });
    await t.deliver(comment("guide", { id: "c1" }));
    await t.drain();
    expect(t.calls.map((call) => call.path)).toEqual([`/${ACCOUNT}/messages`, "/c1/replies"]);
    expect(t.calls[0].body.message.attachment.payload.buttons).toEqual([
      { type: "postback", title: "V60", payload: "f:1:v60" }, { type: "postback", title: "Press", payload: "f:1:press" },
    ]);
    await t.drain();
    expect(texts()).toEqual(["Which one?"]); // waits for the tap
    await t.deliver(tap(1, "v60"));
    await t.drain();
    expect(t.calls.at(-1)!.body.recipient).toEqual({ id: "p1" });
    expect(row("after")).toMatchObject({ status: "scheduled", via: "v60:next", kind: "flow" });
    expect(await t.drain()).toEqual([7200]); // the queue brought it early: back it goes
    later(2);
    await t.drain();
    expect(texts()).toEqual(["Which one?", "V60 guide", "Did it help?"]);
    expect(t.queue).toEqual([]);
  });
  test("each button works once; another button of the same message still works", async () => {
    await add();
    await t.deliver(message("guide"));
    await t.drain();
    for (const exit of ["press", "press", "v60"]) await t.deliver(tap(1, exit));
    await t.drain();
    expect(texts()).toEqual(["Which one?", "Press guide", "V60 guide"]);
  });
  test("a tap counts only from the person who got the message, and only for real buttons", async () => {
    await add();
    await t.deliver(message("guide"));
    await t.drain();
    for (const event of [tap(1, "v60", "stranger"), tap(1, "nothing"), tap(99, "v60"), tap(1, "next")]) expect((await t.deliver(event)).status).toBe(200);
    await t.drain();
    expect(texts()).toEqual(["Which one?"]);
  });
  test("writing something else stops the follow-up", async () => {
    await add();
    await t.deliver(message("guide"));
    await t.drain();
    await t.deliver(tap(1, "v60"));
    await t.drain();
    setSystemTime((now += 60_000));
    await t.deliver(message("thanks!"));
    later(2);
    await t.drain();
    expect(texts()).not.toContain("Did it help?");
    expect(row("after").status).toBe("stopped");
  });
  test("nothing goes out after Instagram's 24 hours", async () => {
    await add({ nodes: { a: say("one"), w: { type: "wait", hours: 23 }, b: say("two"), x: { type: "wait", hours: 2 }, c: say("three") }, wires: { "start:next": "a", "a:next": "w", "w:next": "b", "b:next": "x", "x:next": "c" } });
    await t.deliver(message("guide"));
    await t.drain();
    later(23);
    await t.drain();
    later(2);
    await t.drain();
    expect(texts()).toEqual(["one", "two"]);
    expect(row("c")).toMatchObject({ status: "failed" });
  });
  test("a limit in the middle of a flow waits and then goes on", async () => {
    await add();
    await t.deliver(message("guide"));
    await t.drain();
    await t.deliver(tap(1, "v60"));
    const answer = t.answer;
    t.answer = () => ({ error: { code: 613 } });
    expect(await t.drain()).toEqual([300]);
    t.answer = answer;
    later(1);
    await t.drain();
    expect(row("v60").status).toBe("sent");
    expect(row("after").status).toBe("scheduled");
  });
  test("changing or turning off the flow halfway stops it with a reason", async () => {
    const id = await add();
    for (const person of ["a", "b"]) await t.deliver(message("guide", person));
    await t.drain();
    await t.deliver(tap(1, "press", "a"));
    await t.json(`/api/rules/${id}`, "PATCH", { flow: { nodes: { other: say("New") }, wires: { "start:next": "other" } } });
    await t.drain();
    expect(row("press").reason).toContain("flow changed");
    await t.json(`/api/rules/${id}`, "PATCH", { enabled: false });
    await t.deliver(tap(2, "press", "b"));
    expect(t.queue).toEqual([]);
  });
  test("a run that stops right after sending still continues, without repeating", async () => {
    await add({ nodes: { a: say("one"), b: say("two") }, wires: { "start:next": "a", "a:next": "b" } });
    await t.deliver(message("guide"));
    const prepare = t.env.DB.prepare;
    t.env.DB.prepare = (sql: string) => {
      if (sql.includes("INSERT OR IGNORE INTO sends")) throw new Error("D1 down");
      return prepare(sql);
    };
    const job = { ...t.queue[0] };
    await expect(t.drain()).rejects.toThrow();
    t.env.DB.prepare = prepare;
    t.queue.push(job); // the queue delivers it again
    await t.drain();
    await t.drain();
    expect(texts()).toEqual(["one", "two"]);
  });
  test("the hourly job brings back a step the queue lost", async () => {
    await add({ nodes: { w: { type: "wait", hours: 1 }, a: say("one") }, wires: { "start:next": "w", "w:next": "a" } });
    await t.deliver(message("guide"));
    t.queue.length = 0;
    later(1.5);
    await worker.scheduled({} as any, t.env);
    await t.drain();
    expect(texts()).toEqual(["one"]);
  });
});

describe("do they follow the account", () => {
  const follows = { type: "follows" };
  const gate = {
    nodes: {
      ask: say("Want the guide?", [{ id: "go", label: "Send it" }]),
      check: follows,
      gift: say("Here is the guide"),
      please: say("Follow me first", [{ id: "done", label: "I follow you" }]),
      again: follows,
      gift2: say("Thanks, here it is"),
      sorry: say("I still do not see it"),
    },
    wires: { "start:next": "ask", "ask:go": "check", "check:yes": "gift", "check:no": "please", "please:done": "again", "again:yes": "gift2", "again:no": "sorry" },
  };
  const consent = { error: { code: 230, message: "User consent is required to access user profile" } };
  // The simulated Instagram: what it says about p1, and the usual answers for everything else.
  const instagram = (profile: () => unknown) => {
    t.answer = (call) => (call.method === "GET" ? profile() : call.path.endsWith("/replies") ? { id: "1" } : { message_id: "m" });
  };
  const lookups = () => t.calls.filter((call) => call.method === "GET");
  async function upToTheCheck() {
    await add(gate);
    await t.deliver(comment("guide"));
    await t.drain();
    expect(lookups()).toEqual([]);
    await t.deliver(tap(1, "go"));
    await t.drain();
  }

  test.each([[true, "Here is the guide"], [false, "Follow me first"]])("follows: %p", async (answer, expected) => {
    instagram(() => ({ is_user_follow_business: answer }));
    await upToTheCheck();
    expect(texts()).toEqual(["Want the guide?", expected]);
    expect(lookups().map((call) => [call.path, call.query.get("fields")])).toEqual([["/p1", "is_user_follow_business"]]);
    expect(t.sends()).toHaveLength(2); // the condition is not a message of its own
    expect(t.sends()[1]).toMatchObject({ status: "sent", node: answer ? "gift" : "please", via: "ask:go", reason: null });
  });
  test("asked again after they follow, and a second tap sends nothing twice", async () => {
    let follower = false;
    instagram(() => ({ is_user_follow_business: follower }));
    await upToTheCheck();
    follower = true;
    for (const event of [tap(2, "done"), tap(2, "done"), tap(1, "go")]) await t.deliver(event);
    await t.drain();
    expect(texts()).toEqual(["Want the guide?", "Follow me first", "Thanks, here it is"]);
    expect(lookups()).toHaveLength(2);
  });
  test.each([
    [consent, "after they write or tap a button"],
    [{ error: { code: 100, message: "nope" } }, "(code 100)"],
    [{ id: "p1" }, "(code 200)"],
  ])("when Instagram does not say, they take No and Activity says why %#", async (profile, why) => {
    instagram(() => profile);
    await upToTheCheck();
    expect(texts()).toEqual(["Want the guide?", "Follow me first"]);
    expect(t.sends()[1]).toMatchObject({ status: "sent", node: "please" });
    expect(t.sends()[1].reason).toContain(why);
    const page = await (await t.admin("/activity?lang=es")).text();
    expect(page).toContain("así que fue por el camino No");
  });
  test("right after a comment there is no consent yet", async () => {
    instagram(() => consent);
    await add({ nodes: { check: follows, yes: say("secret"), no: say("Follow me and write again") }, wires: { "start:next": "check", "check:yes": "yes", "check:no": "no" } }, { publicReply: "Check your DMs" });
    await t.deliver(comment("guide", { id: "c1" }));
    await t.drain();
    expect(t.calls.map((call) => call.path)).toEqual(["/p1", `/${ACCOUNT}/messages`, "/c1/replies"]);
    expect(t.calls[1].body.recipient).toEqual({ comment_id: "c1" });
    expect(texts()).toEqual(["Follow me and write again"]);
    expect(t.sqlite.query("SELECT message FROM rules").get()).toEqual({ message: "secret" });
  });
  test("a limit while asking waits and asks again, without sending anything", async () => {
    let limited = true;
    instagram(() => (limited ? { error: { code: 4 } } : { is_user_follow_business: true }));
    await upToTheCheck();
    expect(texts()).toEqual(["Want the guide?"]);
    expect(t.sends()[1]).toMatchObject({ status: "waiting", node: "check" });
    limited = false;
    later(1);
    await t.drain();
    expect(texts()).toEqual(["Want the guide?", "Here is the guide"]);
  });
  test("nothing is asked or sent for a contact deleted while this was waiting on Instagram", async () => {
    instagram(() => {
      t.sqlite.exec("UPDATE sends SET person_id = ''"); // what deleting the contact does to a row being sent
      return { error: { code: 4 } };
    });
    await upToTheCheck();
    t.calls.length = 0;
    later(1);
    await t.drain();
    expect(t.calls).toEqual([]);
    expect(t.sends()[1]).toMatchObject({ status: "stopped", reason: "The contact was deleted." });
  });
  test("a wait before or after the condition: asked when its time comes", async () => {
    let follower = false;
    instagram(() => ({ is_user_follow_business: follower }));
    await add({
      nodes: { w: { type: "wait", hours: 1 }, check: follows, w2: { type: "wait", hours: 1 }, yes: say("follower"), no: say("stranger") },
      wires: { "start:next": "w", "w:next": "check", "check:yes": "w2", "check:no": "no", "w2:next": "yes" },
    });
    await t.deliver(message("guide"));
    await t.drain();
    expect(lookups()).toEqual([]);
    follower = true;
    later(1);
    await t.drain();
    expect(t.sends()[0]).toMatchObject({ status: "scheduled", node: "yes" });
    expect(texts()).toEqual([]);
    later(1);
    await t.drain();
    expect(texts()).toEqual(["follower"]);
  });
  test("the editor asks for both paths, and warns when nothing comes before the answer", async () => {
    const half = { nodes: { check: follows, yes: say("x") }, wires: { "start:next": "check", "check:yes": "yes" } };
    expect(flowError(cleanFlow(half)!, true)).toBe("Connect both Yes and No.");
    const whole = cleanFlow({ nodes: { check: follows, yes: say("x"), no: say("y") }, wires: { "start:next": "check", "check:yes": "yes", "check:no": "no" } })!;
    expect(problems(whole, { fromComment: true }).check).toMatchObject({ error: false });
    expect(problems(whole, { fromComment: false })).toEqual({});
    expect(problems(cleanFlow(gate)!, { fromComment: true })).toEqual({});
    await add(gate);
    expect((await t.admin("/rules/1")).status).toBe(200);
    expect(await (await t.admin("/")).text()).toContain("flow with 5 messages");
  });
});

describe("found in review", () => {
  const delayed = (...hours: number[]) => ({
    nodes: { ...Object.fromEntries(hours.map((count, i) => [`w${i}`, { type: "wait", hours: count }])), end: say("later") },
    wires: { "start:next": "w0", ...Object.fromEntries(hours.map((_, i) => [`w${i}:next`, i + 1 < hours.length ? `w${i + 1}` : "end"])) },
  });
  test("waits adding up to more than a day do not block the queue", async () => {
    await add(delayed(23, 23), { triggers: ["comment"] });
    await add({ nodes: { a: say("quick") }, wires: { "start:next": "a" } }, { keywords: "other" });
    expect((await t.deliver(comment("guide"))).status).toBe(200);
    await t.deliver(comment("other", { person: "p2" }));
    await t.drain();
    expect(texts()).toEqual(["quick"]);
    later(24);
    await t.drain();
    await worker.scheduled({} as any, t.env);
    expect(texts()).toEqual(["quick"]);
    later(22);
    await t.drain();
    expect(texts()).toEqual(["quick", "later"]);
  });
  test("a webhook delivered twice does not cancel its own wait", async () => {
    await add(delayed(1));
    const event = message("guide");
    await t.deliver(event);
    setSystemTime((now += 5000));
    await t.deliver(event);
    later(1);
    await t.drain();
    expect(texts()).toEqual(["later"]);
  });
  test("nor when the first delivery failed to reach the queue", async () => {
    await add(delayed(1));
    const event = message("guide"), sendBatch = t.env.SEND_QUEUE.sendBatch;
    t.env.SEND_QUEUE.sendBatch = async () => { throw new Error("queue down"); };
    expect((await t.deliver(event)).status).toBe(500);
    t.env.SEND_QUEUE.sendBatch = sendBatch;
    setSystemTime((now += 5000));
    expect((await t.deliver(event)).status).toBe(200);
    later(1);
    await t.drain();
    expect(texts()).toEqual(["later"]);
  });
  test("a photo cancels the wait like a text does, and a tap or our own message does not", async () => {
    await add(delayed(1));
    for (const person of ["photo", "quiet"]) await t.deliver(message("guide", person));
    setSystemTime((now += 60_000));
    await t.deliver(message("", "photo", { text: undefined, attachments: [{ type: "image" }] }));
    await t.deliver(message("hi", "quiet", { is_echo: true }));
    await t.deliver(tap(2, "nothing", "quiet"));
    expect(t.sends().map((send) => [send.person_id, send.status])).toEqual([["photo", "stopped"], ["quiet", "scheduled"]]);
  });
  test("writing also cancels a follow-up that was held by a limit", async () => {
    await add(delayed(1));
    await t.deliver(message("guide"));
    later(1);
    t.answer = () => ({ error: { code: 4 } });
    await t.drain();
    expect(t.sends()[0].status).toBe("waiting");
    setSystemTime((now += 60_000));
    await t.deliver(message("never mind"));
    expect(t.sends()[0].status).toBe("stopped");
  });
  test.each(["__proto__", "constructor", "toString"])("a step called %s is refused", async (name) => {
    const body = `{"triggers":["comment"],"keywords":"guide","flow":{"nodes":{"a":{"type":"message","text":"x"},"${name}":{"type":"message","text":"y"}},"wires":{"start:next":"a"}}}`;
    expect((await t.admin("/api/rules", { method: "POST", body, headers: { "Content-Type": "application/json" } })).status).toBe(422);
  });
});

describe("random flows, with duplicates, crashes and limits", () => {
  // Small seeded generator, so a failure can be repeated.
  const dice = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  function randomFlow(roll: () => number) {
    const size = 2 + Math.floor(roll() * 8);
    const nodes: any = {}, wires: any = { "start:next": "n0" };
    for (let i = 0; i < size; i++) {
      const last = i === size - 1;
      const to = () => `n${i + 1 + Math.floor(roll() * (size - i - 1))}`;
      if (!last && i && roll() < 0.25) (nodes[`n${i}`] = { type: "wait", hours: 1 }), (wires[`n${i}:next`] = to());
      else if (!last && roll() < 0.2) (nodes[`n${i}`] = { type: "follows" }), (wires[`n${i}:yes`] = to()), (wires[`n${i}:no`] = to());
      else {
        const taps = last ? 0 : Math.floor(roll() * 3);
        nodes[`n${i}`] = say(`text ${i}`, Array.from({ length: taps }, (_, b) => ({ id: `b${b}`, label: `B${b}` })));
        if (taps) for (let b = 0; b < taps; b++) wires[`n${i}:b${b}`] = to();
        else if (!last) wires[`n${i}:next`] = to();
      }
    }
    // Drop what cannot be reached, as the editor would ask.
    const flow = cleanFlow({ nodes, wires })!;
    const loose = Object.entries(problems(flow, { fromComment: false })).filter(([, p]) => p.text.startsWith("Loose")).map(([id]) => id);
    for (const id of loose) delete nodes[id];
    for (const key of Object.keys(wires)) if (loose.includes(key.split(":")[0])) delete wires[key];
    return { nodes, wires };
  }

  test("every message at most once per path, and every one ends with a visible result", async () => {
    let sent = 0;
    for (let seed = 1; seed <= 150; seed++) {
      restoreFetch();
      const roll = dice(seed);
      t = await setup();
      await add(randomFlow(roll));
      const accepted: string[] = [];
      let limited = 0;
      t.answer = (call) => {
        if (roll() < 0.1 && limited++ < 5) return { error: { code: 4 } };
        if (call.method === "GET") return roll() < 0.3 ? { error: { code: 230 } } : { is_user_follow_business: roll() < 0.5 };
        const text = JSON.stringify(call.body.message);
        accepted.push(text);
        return { message_id: "m" };
      };
      const prepare = t.env.DB.prepare;
      const flaky = (sql: string) => {
        // Fails around the steps where a crash would hurt most.
        if (/INSERT OR IGNORE INTO sends|SELECT \* FROM sends|SELECT id, due_at/.test(sql) && roll() < 0.08) throw new Error("D1 down");
        return prepare(sql);
      };
      const event = message("guide");
      await t.deliver(event);
      await t.deliver(event);
      const tapped = new Set<string>();
      for (let round = 0; round < 60 && (t.queue.length || round < 3); round++) {
        const jobs = t.queue.map((job) => ({ ...job }));
        t.env.DB.prepare = flaky;
        try {
          await t.drain();
        } catch {
          t.queue.push(...jobs); // everything in the batch may come back
        }
        if (roll() < 0.3) t.queue.push(...jobs.slice(0, 1));
        t.env.DB.prepare = prepare;
        for (const call of t.calls) for (const button of call.body?.message?.attachment?.payload?.buttons ?? []) {
          const [, id, exit] = button.payload.split(":");
          if (tapped.has(button.payload) || t.sends().find((send) => send.id === Number(id))?.status !== "sent") continue;
          tapped.add(button.payload);
          await t.deliver(tap(Number(id), exit));
          if (roll() < 0.5) await t.deliver(tap(Number(id), exit));
        }
        later(1.1 * roll());
      }
      const rows = t.sends();
      expect([seed, rows.filter((send) => !["sent", "failed", "stopped"].includes(send.status))]).toEqual([seed, []]);
      expect([seed, accepted.length]).toEqual([seed, rows.filter((send) => send.status === "sent").length]);
      expect(new Set(rows.map((send) => send.event_id)).size).toBe(rows.length);
      sent += accepted.length;
    }
    expect(sent).toBeGreaterThan(200);
  }, 60_000);
});

describe("the panel", () => {
  const form = (fields: Record<string, string>) => ({ method: "POST", body: new URLSearchParams({ keywords: "guide", triggers: "comment", ...fields }) });
  const island = async (response: Response) => JSON.parse((await response.text()).match(/id="flow-data">([^]*?)<\/script>/)![1]);

  test("first flow asks Instagram for button taps, once; if it refuses, nothing is lost", async () => {
    t.sqlite.exec("DELETE FROM settings WHERE key = 'taps'");
    t.answer = () => ({ error: { code: 1, message: "no" } });
    const refused = await t.admin("/rules", form({ flow: JSON.stringify(coffee) }));
    expect(refused.status).toBe(422);
    const data = await island(refused);
    expect(data.error).toContain("button taps");
    expect(data.flow.nodes.ask.text).toBe("Which one?");
    t.answer = () => ({ success: true });
    t.calls.length = 0;
    expect((await t.admin("/rules", form({ flow: JSON.stringify(coffee) }))).status).toBe(303);
    expect(t.calls.find((call) => call.path.endsWith("/subscribed_apps"))!.body.subscribed_fields).toContain("messaging_postbacks");
    t.calls.length = 0;
    await t.admin("/rules/1", form({ flow: JSON.stringify(coffee) }));
    expect(t.calls).toEqual([]);
  });
  test("opens with the flow, its numbers, and text that cannot break out of the page", async () => {
    const id = await add({ ...coffee, nodes: { ...coffee.nodes, press: say("</script><script>alert(1)</script>") } });
    await t.deliver(message("guide"));
    await t.drain();
    await t.deliver(tap(1, "v60"));
    await t.drain();
    const response = await t.admin(`/rules/${id}`);
    const html = await response.clone().text();
    expect(html).not.toContain("<script>alert");
    const data = await island(response);
    expect(data.counts).toMatchObject({ ask: 1, "ask:v60": 1, v60: 1 });
    expect(data.numbers).toEqual({ sent: 2, people: 1, tapped: 1, linked: 0, clicked: 0, failed: 0 });
    expect(data.flow.nodes.press.text).toContain("</script>");
    expect(await (await t.admin("/")).text()).toContain("flow with 4 messages");
    expect(await (await t.admin("/activity")).text()).toContain("tapped a button");
  });
  test("a plain rule can become a flow with its message and link", async () => {
    const { id }: any = await (await t.json("/api/rules", "POST", rule({ buttonTitle: "Open", buttonUrl: "https://x.co" }))).json();
    const { flow } = await island(await t.admin(`/rules/${id}?flow`));
    expect(Object.values(flow.nodes)[0]).toMatchObject({ text: "Here it is", buttons: [{ label: "Open", url: "https://x.co" }] });
  });
});

describe("checking", () => {
  const texts = (flow: any, fromComment = true) => Object.fromEntries(Object.entries(problems(cleanFlow(flow), { fromComment })).map(([id, p]: any) => [id, `${p.error ? "error" : "warning"}: ${p.text}`]));
  test("the example is fine", () => expect(texts(coffee)).toEqual({}));
  test("a second message after a comment warns, unless they already wrote", () => {
    const two = { nodes: { a: say("one"), b: say("two") }, wires: { "start:next": "a", "a:next": "b" } };
    expect(texts(two).b).toStartWith("warning: May not arrive");
    expect(texts(two, false)).toEqual({});
  });
  test.each([
    ["empty text", { nodes: { a: say(" ") }, wires: { "start:next": "a" } }, "Write the message."],
    ["bad link", { nodes: { a: say("x", [{ id: "l", label: "Go", url: "http://x.co" }]) }, wires: { "start:next": "a" } }, "The link must start with https://"],
    ["dead button", { nodes: { a: say("x", [{ id: "b", label: "Go" }]) }, wires: { "start:next": "a" } }, "A button goes nowhere. Connect it or remove it."],
    ["loose step", { nodes: { a: say("x"), b: say("y") }, wires: { "start:next": "a" } }, "Loose step: connect it or delete it."],
    ["no start", { nodes: { a: say("x") }, wires: {} }, "Connect the first message."],
  ])("refuses to save: %s", async (_, flow, text) => {
    expect(flowError(cleanFlow(flow)!, true)).toBe(text as any);
    const response = await t.json("/api/rules", "POST", rule({ flow }));
    expect(response.status).toBe(422);
    expect(((await response.json()) as any).errors).toEqual({ flow: text });
  });
  test.each([
    [{ nodes: { a: say("x"), b: say("y") }, wires: { "start:next": "a", "a:next": "b", "b:next": "a" } }], // loop
    [{ nodes: { a: say("x") }, wires: { "start:next": "ghost" } }], [{ nodes: { a: { type: "code" } }, wires: {} }], [{ nodes: {}, wires: {} }],
    [{ nodes: { "a:b": say("x") }, wires: {} }], [{ nodes: { a: say("x", Array(4).fill({ id: "b", label: "B" })) }, wires: {} }],
    [{ nodes: { a: { type: "wait", hours: 1000 } }, wires: {} }], [{ nodes: { a: say("x") }, wires: { "start:next": "constructor" } }], ["not json"], [[1]],
  ])("rejects a malformed flow %#", async (flow) => {
    expect((await t.json("/api/rules", "POST", rule({ flow }))).status).toBe(422);
  });
  test("a flow can be read back, edited in part and turned into a plain rule", async () => {
    const id = await add();
    expect((await (await t.json(`/api/rules/${id}`, "PATCH", { keywords: "new" })).json() as any).flow.nodes.ask.text).toBe("Which one?");
    expect(await (await t.json(`/api/rules/${id}`, "PATCH", { flow: null, message: "Plain" })).json()).toMatchObject({ flow: null, message: "Plain" });
  });
});
