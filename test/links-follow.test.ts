import { afterEach, expect, test } from "bun:test";
import { message, restoreFetch, rule, setup } from "./helpers";
import { ruleNumbers } from "../src/stats";
afterEach(restoreFetch);
test("a link after the follower condition is counted", async () => {
  const t = await setup();
  await t.admin("/setup/links", { method: "POST", body: new URLSearchParams({ on: "yes" }) });
  const say = (url: string) => ({ type: "message", text: "Hi", buttons: [{ id: "go", label: "Open", url }], x: 0, y: 0 });
  const flow = { start: { x: 0, y: 0 }, nodes: { q: { type: "follows", x: 0, y: 0 }, a: say("https://yes.test/"), b: say("https://no.test/") }, wires: { "start:next": "q", "q:yes": "a", "q:no": "b" } };
  const saved = await t.json("/api/rules", "POST", rule({ triggers: ["message"], flow }));
  expect(await saved.clone().text()).not.toContain("errors");
  const answer = t.answer;
  t.answer = (call) => (call.method === "GET" ? { is_user_follow_business: true } : answer(call));
  await t.deliver(message("guide")); await t.drain();
  const url = t.calls.filter((c) => c.path.endsWith("/messages")).at(-1)!.body.message.attachment.payload.buttons[0].url;
  const response = await t.request(url.replace("https://keyreply.test", ""), { headers: { "User-Agent": "iPhone Instagram" } });
  expect(response.headers.get("location")).toBe("https://yes.test/");
  expect(await ruleNumbers(t.env, 1)).toMatchObject({ sent: 1, linked: 1, clicked: 1 });
});
