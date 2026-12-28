// What a flow is and when it can work. Shared by the editor in the browser and the Worker.
//
// { start: {x, y},
//   nodes: { id: {type: "message", text, buttons: [{id, label, url?}], x, y} | {type: "wait", hours, x, y} | {type: "follows", x, y} },
//   wires: { "start:next": id, "id:next": id, "id:<button id>": id, "id:yes": id, "id:no": id } }
//
// A button with a url opens it. A button without one is an exit: tapping it follows its wire.
// A message without such buttons goes on by "next" as soon as it is sent.
// "follows" asks Instagram whether the person follows the account, at the moment it is reached. It goes by "yes" or
// "no", and by "no" too when Instagram does not say.

export const MAX_STEPS = 30;
export const WAITS = [1, 2, 6, 12, 23];

/** @param {any} node @returns {string[]} */
export const exits = (node) => {
  if (node?.type === "follows") return ["yes", "no"];
  const taps = node?.type === "message" ? node.buttons.filter((/** @type {any} */ button) => button.url === undefined).map((/** @type {any} */ button) => button.id) : [];
  return taps.length ? taps : ["next"];
};
/** @param {any} flow @param {string} id @returns {string[]} */
export const children = (flow, id) => exits(flow.nodes[id]).map((exit) => flow.wires[`${id}:${exit}`]).filter(Boolean);

/** @param {any} flow @param {string} from @param {string} to @returns {boolean} */
export function reaches(flow, from, to, seen = new Set()) {
  if (from === to) return true;
  if (seen.has(from)) return false;
  seen.add(from);
  return children(flow, from).some((child) => reaches(flow, child, to, seen));
}

/**
 * The next message or condition after leaving a step, adding up the waits on the way.
 * @param {any} flow @param {string} id @param {string} exit @returns {{node: string, hours: number} | null}
 */
export function nextStop(flow, id, exit) {
  let node = flow.wires[`${id}:${exit}`];
  let hours = 0;
  for (let steps = 0; node && steps <= MAX_STEPS; steps++) {
    const step = flow.nodes[node];
    if (!step) return null;
    if (step.type !== "wait") return { node, hours };
    hours += step.hours;
    node = flow.wires[`${node}:next`];
  }
  return null;
}

/**
 * The first message a flow can send, as a preview. Null if nothing is connected.
 * @param {any} flow @returns {any}
 */
export function firstMessage(flow) {
  let next = nextStop(flow, "start", "next");
  while (next && flow.nodes[next.node].type === "follows") next = nextStop(flow, next.node, "yes") ?? nextStop(flow, next.node, "no");
  return next && flow.nodes[next.node];
}

/**
 * What to fix, by step. "error" stops saving; the rest are warnings.
 * @param {any} flow @param {{fromComment: boolean}} options
 * @returns {Record<string, {text: string, error: boolean}>}
 */
export function problems(flow, { fromComment }) {
  /** @type {Record<string, {text: string, error: boolean}>} */
  const found = {};
  const add = (/** @type {string} */ id, /** @type {string} */ text, error = true) => { if (!found[id] || (error && !found[id].error)) found[id] = { text, error }; };
  if (!firstMessage(flow)) add("start", "Connect the first message.");
  const seen = new Set();
  const walk = (/** @type {string} */ id, /** @type {boolean} */ answered, /** @type {boolean} */ sent, /** @type {number} */ hours) => {
    const key = [id, answered, sent, Math.min(hours, 24)].join();
    if (seen.has(key)) return;
    seen.add(key);
    const node = flow.nodes[id];
    if (node?.type === "wait") {
      hours += node.hours;
      if (answered && hours >= 24) add(id, "Instagram only allows messages within 24 hours of their last reply.", false);
    }
    if (node?.type === "message") {
      if (sent && !answered) add(id, "May not arrive: first the person has to tap a button.", false);
      sent = true;
    }
    if (node?.type === "follows" && !answered) add(id, "Instagram cannot tell yet: without a button before this, they take No.", false);
    for (const exit of exits(node)) {
      const to = flow.wires[`${id}:${exit}`];
      const tap = node?.type === "message" && exit !== "next";
      if (to) walk(to, answered || tap, sent, tap ? 0 : hours);
    }
  };
  walk("start", !fromComment, false, 0);
  for (const [id, node] of Object.entries(flow.nodes)) {
    if (node.type === "message") {
      if (!node.text.trim()) add(id, "Write the message.");
      for (const button of node.buttons) {
        if (!button.label.trim()) add(id, "Write the button text.");
        else if (button.url !== undefined && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(button.url)) add(id, "The link must start with https://");
        else if (button.url === undefined && !flow.wires[`${id}:${button.id}`]) add(id, "A button goes nowhere. Connect it or remove it.");
      }
    }
    if (node.type === "follows" && exits(node).some((exit) => !flow.wires[`${id}:${exit}`])) add(id, "Connect both Yes and No.");
    if (!reaches(flow, "start", id)) add(id, "Loose step: connect it or delete it.");
  }
  return found;
}

/**
 * Accepts only the shape above. Returns null for anything else.
 * @param {any} input @returns {any}
 */
export function cleanFlow(input) {
  const isObject = (/** @type {any} */ value) => value && typeof value === "object" && !Array.isArray(value);
  // Not "constructor" and the like: plain objects already have those.
  const id = { test: (/** @type {any} */ value) => typeof value === "string" && /^[\w-]{1,20}$/.test(value) && !(value in {}) };
  const place = (/** @type {any} */ value) => ({ x: Math.round(Number(value?.x)) || 0, y: Math.round(Number(value?.y)) || 0 });
  if (!isObject(input) || !isObject(input.nodes) || !isObject(input.wires)) return null;
  const entries = Object.entries(input.nodes);
  if (!entries.length || entries.length > MAX_STEPS) return null;
  /** @type {any} */
  const flow = { start: place(input.start), nodes: {}, wires: {} };
  for (const [key, node] of entries) {
    if (!id.test(key) || key === "start" || !isObject(node)) return null;
    if (node.type === "wait") {
      const hours = Number(node.hours);
      if (!Number.isInteger(hours) || hours < 1 || hours > 23) return null;
      flow.nodes[key] = { type: "wait", hours, ...place(node) };
    } else if (node.type === "follows") {
      flow.nodes[key] = { type: "follows", ...place(node) };
    } else if (node.type === "message") {
      const buttons = node.buttons ?? [];
      if (typeof node.text !== "string" || node.text.length > 640 || !Array.isArray(buttons) || buttons.length > 3) return null;
      if (buttons.some((button) => !isObject(button) || !id.test(button.id) || button.id === "next" || typeof button.label !== "string" || button.label.length > 20 || (button.url != null && (typeof button.url !== "string" || button.url.length > 2000)))) return null;
      if (new Set(buttons.map((button) => button.id)).size !== buttons.length) return null;
      flow.nodes[key] = { type: "message", text: node.text.trim(), buttons: buttons.map(({ id, label, url }) => ({ id, label: label.trim(), ...(url == null ? {} : { url: url.trim() }) })), ...place(node) };
    } else return null;
  }
  for (const [key, to] of Object.entries(input.wires)) {
    const [from, exit, extra] = key.split(":");
    if (extra !== undefined || typeof to !== "string" || !Object.hasOwn(flow.nodes, to) || (from !== "start" && !Object.hasOwn(flow.nodes, from))) return null;
    if (exits(flow.nodes[from]).includes(exit)) flow.wires[key] = to; // left over from a removed button: dropped
  }
  for (const key of Object.keys(flow.nodes)) if (children(flow, key).some((child) => reaches(flow, child, key))) return null; // no loops
  return flow;
}
