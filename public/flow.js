// The flow editor. Wide screens get a free canvas; on a phone the same flow lays itself out from top to bottom.
import { WAITS, children, exits, problems, reaches } from "./flow-model.js";

const $ = (id) => document.getElementById(id);
const esc = (text) => String(text ?? "").replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const uid = () => "n" + Math.random().toString(36).slice(2, 9);
const data = JSON.parse($("flow-data").textContent);
const t = (text, count) => (data.texts[text] ?? text).replace("{count}", count);
const { rule, flow } = data;
const stage = $("stage"), world = $("world"), wires = $("wires"), panel = $("panel"), form = $("flow-form");
let view = { x: 0, y: 0, k: 1 }, selected = null, phone = false, spots = {}, changed = Boolean(data.unsaved);

const nodeOf = (id) => (id === "start" ? flow.start : flow.nodes[id]);
const ids = () => ["start", ...Object.keys(flow.nodes)];
const next = (id, exit) => flow.wires[`${id}:${exit}`];
const check = () => problems(flow, { fromComment: rule.triggers.includes("comment") });
const card = (id) => world.querySelector(`[data-node="${id}"]`);
// A tap can come from a message Instagram never confirmed, so a share can pass 100.
const share = (part, whole) => (whole ? ` (${Math.min(100, Math.round((part / whole) * 100))}%)` : "");
const hours = (count) => (Number(count) === 1 ? t("1 hour") : t("{count} hours", count));

// ---------- drawing ----------
function exitName(id, exit) {
  if (flow.nodes[id]?.type === "follows") return t(exit === "yes" ? "Yes" : "No");
  if (exit !== "next") return flow.nodes[id].buttons.find((button) => button.id === exit).label || t("Button");
  return t(id === "start" ? "Then" : "After");
}
function cardHtml(id, problem) {
  const node = flow.nodes[id];
  const [name, body] = id === "start"
    ? [t("When they write"), `<span class="word">${esc(rule.keywords || "…")}</span>`]
    : node.type === "wait"
      ? [t("Wait"), esc(hours(node.hours))]
      : node.type === "follows" ? [t("Condition"), esc(t("Follows you?"))]
      : [t("Send a message"), `<span class="say">${esc(node.text || t("Write the message."))}${node.buttons.filter((button) => button.url !== undefined).map((button) => `<span class="say-link">${esc(button.label || t("Button"))}</span>`).join("")}</span>`];
  const total = id === "start" ? data.numbers.people : data.counts[id];
  const sent = total ? `<span class="count">${esc(t(id === "start" ? "People: {count}" : "{count} sent", total))}</span>` : "";
  const linked = data.counts[`${id}#linked`], clicked = data.counts[`${id}#clicked`] ?? 0;
  const opened = linked ? `<span class="count">${esc(t("Opened the link: {count}", clicked) + share(clicked, linked))}</span>` : "";
  const flag = problem ? `<span class="flag${problem.error ? "" : " soft"}">${esc(t(problem.text))}</span>` : "";
  const ports = exits(node).map((exit) => {
    const linked = next(id, exit), label = exitName(id, exit), taps = data.counts[`${id}:${exit}`];
    return `<div class="port"><span>${esc(label)}${taps && exit !== "next" ? `<small>${esc(t("{count} tapped", taps) + share(taps, data.counts[id]))}</small>` : ""}</span><button type="button" data-exit="${exit}"${linked ? ' class="on"' : ""} aria-label="${esc(`${t(linked ? "Connected" : "Add step")}: ${label}`)}"><i>${linked ? "" : "+"}</i></button></div>`;
  });
  return `<div class="card-top">${esc(name)}</div><button type="button" class="card-body">${body}${sent}${opened}${flag}</button><div class="ports">${ports.join("")}</div>`;
}
function render() {
  phone = innerWidth < 704;
  world.classList.toggle("down", phone);
  const found = check();
  world.querySelectorAll(".card").forEach((element) => element.remove());
  for (const id of ids()) {
    const element = document.createElement("div");
    element.className = `card${selected === id ? " selected" : ""}${found[id]?.error ? " wrong" : ""}`;
    element.dataset.node = id;
    element.innerHTML = cardHtml(id, found[id]);
    world.append(element);
  }
  spots = phone ? arrange() : Object.fromEntries(ids().map((id) => [id, nodeOf(id)]));
  ids().forEach(place);
  drawWires();
  $("title").textContent = rule.keywords || t("New flow");
}
function place(id) {
  card(id).style.left = `${spots[id].x}px`;
  card(id).style.top = `${spots[id].y}px`;
}
// A tidy tree in layers. "along" follows the flow: down on a phone, right on wide screens. A wire that skips
// layers, because two ways meet further on, gets a lane of its own instead of passing behind the cards.
let lanes = {};
function arrange() {
  const size = Object.fromEntries(ids().map((id) => [id, phone ? [card(id).offsetHeight, card(id).offsetWidth] : [card(id).offsetWidth, card(id).offsetHeight]]));
  const [gapAlong, gapAcross] = phone ? [56, 14] : [90, 32], laneWidth = 24;
  const layer = {}, parent = {}, across = {}, branch = {}, lane = {};
  const sink = (id, depth) => {
    if (depth <= (layer[id] ?? -1)) return;
    layer[id] = depth;
    children(flow, id).forEach((child) => sink(child, depth + 1));
  };
  const linked = new Set(Object.values(flow.wires));
  const roots = ids().filter((id) => id === "start" || !linked.has(id));
  roots.forEach((id) => sink(id, id === "start" ? 0 : 1));
  for (const id of ids()) for (const child of children(flow, id)) if (layer[child] === layer[id] + 1) parent[child] ??= id;

  const start = []; // where each layer begins
  for (let depth = 0, at = 0; depth <= Math.max(...Object.values(layer)); depth++) {
    start.push([at, Math.max(...ids().filter((id) => layer[id] === depth).map((id) => size[id][0]), 0)]);
    at += start[depth][1] + gapAlong;
  }
  const shift = (id, by) => {
    across[id] += by;
    for (const item of branch[id]) item.lane ? (lane[item.lane] += by) : shift(item.id, by);
  };
  const put = (id, from) => {
    across[id] = from;
    branch[id] = [];
    let at = from;
    for (const exit of exits(flow.nodes[id])) {
      const child = next(id, exit);
      if (child && parent[child] === id && across[child] === undefined) {
        branch[id].push({ id: child });
        at = put(child, at) + gapAcross;
      } else if (child && layer[child] > layer[id] + 1) {
        branch[id].push({ lane: `${id}:${exit}` });
        lane[`${id}:${exit}`] = at + laneWidth / 2;
        at += laneWidth + gapAcross;
      }
    }
    const used = branch[id].length ? at - gapAcross - from : 0, own = size[id][1];
    if (used > own) across[id] += (used - own) / 2;
    else for (const item of branch[id]) item.lane ? (lane[item.lane] += (own - used) / 2) : shift(item.id, (own - used) / 2);
    return from + Math.max(used, own);
  };
  let at = 0;
  for (const root of roots) at = put(root, at) + gapAcross * 2;

  const point = (along, side) => (phone ? [side, along] : [along, side]);
  lanes = Object.fromEntries(Object.entries(lane).map(([key, side]) => {
    const last = start[layer[flow.wires[key]] - 1];
    return [key, [point(start[layer[key.split(":")[0]] + 1][0], side), point(last[0] + last[1], side)]];
  }));
  return Object.fromEntries(ids().map((id) => {
    const [x, y] = point(start[layer[id]][0], across[id]);
    return [id, { x, y }];
  }));
}
const toWorld = (x, y) => {
  const box = stage.getBoundingClientRect();
  return [(x - box.left - view.x) / view.k, (y - box.top - view.y) / view.k];
};
function outPoint(id, exit) {
  const box = card(id).querySelector(`[data-exit="${exit}"] i`)?.getBoundingClientRect();
  return box && toWorld(box.left + box.width / 2, box.top + box.height / 2);
}
const inPoint = (id) => (phone ? [spots[id].x + card(id).offsetWidth / 2, spots[id].y] : [spots[id].x, spots[id].y + 24]);
function curve([x1, y1], [x2, y2]) {
  const pull = Math.max(30, Math.abs(phone ? y2 - y1 : x2 - x1) / 2);
  return phone ? `M${x1} ${y1}C${x1} ${y1 + pull} ${x2} ${y2 - pull} ${x2} ${y2}` : `M${x1} ${y1}C${x1 + pull} ${y1} ${x2 - pull} ${y2} ${x2} ${y2}`;
}
function drawWires(pulling) {
  world.querySelectorAll(".cut").forEach((element) => element.remove());
  let html = "";
  for (const [key, to] of Object.entries(flow.wires)) {
    const from = outPoint(...key.split(":")), end = inPoint(to);
    if (!from) continue;
    const [enter, leave] = (phone && lanes[key]) || [];
    const [a, b] = enter ? [enter, leave] : [from, end];
    html += `<path d="${enter ? `${curve(from, enter)}L${leave[0]} ${leave[1]}${curve(leave, end)}` : curve(from, end)}"/><circle cx="${end[0]}" cy="${end[1]}" r="5"/>`;
    const cut = document.createElement("button");
    cut.type = "button";
    cut.className = "cut";
    cut.dataset.cut = key;
    cut.setAttribute("aria-label", `${t("Remove connection")}: ${exitName(...key.split(":"))}`);
    cut.innerHTML = "<span>✕</span>";
    cut.style.left = `${(a[0] + b[0]) / 2}px`;
    cut.style.top = `${(a[1] + b[1]) / 2}px`;
    world.append(cut);
  }
  if (pulling) html += `<path class="pulling" d="${curve(...pulling)}"/>`;
  wires.innerHTML = html;
}

// ---------- view ----------
function applyView() {
  world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
  stage.style.backgroundPosition = `${view.x}px ${view.y}px`;
  stage.style.backgroundSize = `${24 * view.k}px ${24 * view.k}px`;
}
function fit() {
  const boxes = ids().map((id) => [spots[id].x, spots[id].y, spots[id].x + card(id).offsetWidth, spots[id].y + card(id).offsetHeight]);
  const [left, top] = [0, 1].map((i) => Math.min(...boxes.map((box) => box[i]))), [right, bottom] = [2, 3].map((i) => Math.max(...boxes.map((box) => box[i])));
  const width = stage.clientWidth, height = stage.clientHeight, pad = phone ? 12 : 48;
  // A phone moves down the flow, so there only the width has to fit.
  view.k = Math.max(0.45, Math.min(1, (width - pad * 2) / (right - left), phone ? 1 : (height - pad * 2) / (bottom - top)));
  view.x = (width - (right - left) * view.k) / 2 - left * view.k;
  view.y = phone ? 20 - top * view.k : (height - (bottom - top) * view.k) / 2 - top * view.k;
  applyView();
  drawWires();
}
function zoom(by, x = stage.clientWidth / 2, y = stage.clientHeight / 2) {
  const k = Math.min(1.6, Math.max(0.35, view.k * by));
  view = { x: x - ((x - view.x) * k) / view.k, y: y - ((y - view.y) * k) / view.k, k };
  applyView();
}

// ---------- changing the flow ----------
function update() {
  changed = true;
  render();
}
function dropDeadWires() {
  for (const key in flow.wires) {
    const [id, exit] = key.split(":");
    if ((id !== "start" && !flow.nodes[id]) || !flow.nodes[flow.wires[key]] || !exits(flow.nodes[id]).includes(exit)) delete flow.wires[key];
  }
}
function connect(id, exit, to) {
  if (to === "start" || reaches(flow, to, id)) return note(t("That would go around forever."));
  flow.wires[`${id}:${exit}`] = to;
  update();
}
function addStep(type, from, exit, at) {
  const id = uid(), after = next(from, exit), origin = nodeOf(from);
  const [x, y] = at ?? [origin.x + 340, origin.y + 40 * exits(flow.nodes[from]).indexOf(exit)];
  const fields = { message: { text: "", buttons: [] }, wait: { hours: 2 }, follows: {} }[type];
  flow.nodes[id] = { type, ...fields, x, y };
  flow.wires[`${from}:${exit}`] = id;
  if (after) flow.wires[`${id}:${exits(flow.nodes[id])[0]}`] = after; // goes in between
  closeMenu();
  update();
  openPanel(id);
}
function removeStep(id) {
  const [heir, ...others] = children(flow, id); // a step with one way out is bridged
  for (const key in flow.wires) if (flow.wires[key] === id) heir && !others.length ? (flow.wires[key] = heir) : delete flow.wires[key];
  delete flow.nodes[id];
  dropDeadWires();
}

// ---------- menu, notes and the side panel ----------
let menu, warning;
function closeMenu() {
  menu?.remove();
  menu = null;
}
function openMenu(id, exit, x, y, at) {
  closeMenu();
  const box = stage.getBoundingClientRect();
  menu = document.createElement("div");
  menu.className = "menu";
  menu.innerHTML = `<button type="button" class="button quiet" data-add="message">${esc(t("Send a message"))}</button><button type="button" class="button quiet" data-add="wait">${esc(t("Wait"))}</button><button type="button" class="button quiet" data-add="follows">${esc(t("Check if they follow you"))}</button>`;
  menu.addEventListener("click", (event) => {
    const type = event.target.closest("[data-add]")?.dataset.add;
    if (type) addStep(type, id, exit, at);
  });
  stage.append(menu);
  menu.style.left = `${Math.max(8, Math.min(x - box.left, box.width - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y - box.top, box.height - menu.offsetHeight - 8))}px`;
  menu.firstChild.focus();
}
function note(text, stay) {
  warning?.remove();
  warning = Object.assign(document.createElement("p"), { className: "notice bad flow-note", textContent: text });
  warning.setAttribute("role", "alert");
  stage.append(warning);
  if (!stay) setTimeout(() => warning.remove(), 4000);
}
function closePanel() {
  const id = selected;
  panel.hidden = true;
  selected = null;
  render();
  if (id) card(id)?.querySelector(".card-body").focus();
}
const option = (value, label, current) => `<option value="${esc(value)}"${String(value) === String(current ?? "") ? " selected" : ""}>${esc(label)}</option>`;
const field = (label, control) => `<label class="field"><b>${esc(t(label))}</b>${control}</label>`;
function numbersHtml() {
  const { sent, people, tapped, linked, clicked, failed } = data.numbers;
  if (!sent && !failed) return "";
  const rows = [["Messages sent", sent], ["People", people], tapped && ["Tapped a button", tapped + share(tapped, people)], linked && ["Opened a link", clicked + share(clicked, linked)], failed && ["Not delivered", failed]].filter(Boolean);
  return `<section><h3>${esc(t("Last 30 days"))}</h3><dl class="numbers">${rows.map(([label, value]) => `<div><dt>${esc(t(label))}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl></section>`;
}
function openPanel(id) {
  selected = id;
  world.querySelectorAll(".card").forEach((element) => element.classList.toggle("selected", element.dataset.node === id));
  const node = flow.nodes[id];
  let title, body;
  if (id === "start") {
    title = "When they write";
    const inComments = rule.triggers.includes("comment");
    body = numbersHtml() + field("When someone writes", `<input data-rule="keywords" value="${esc(rule.keywords)}" autocomplete="off">`)
      + `<p class="hint">${esc(t("Separate keywords with commas. Capitals and accents do not matter. Use * to answer everything."))}</p>`
      + `<fieldset><legend>${esc(t("Where"))}</legend>${[["comment", "Comments"], ["message", "Direct messages"], ["story", "Story replies"]].map(([value, label]) => `<label class="check"><input type="checkbox" data-trigger="${value}"${rule.triggers.includes(value) ? " checked" : ""}>${esc(t(label))}</label>`).join("")}</fieldset>`
      + (inComments ? field("Also reply in public", `<input data-rule="publicReply" maxlength="300" value="${esc(rule.publicReply)}" placeholder="${esc(t("Sent! Check your messages."))}">`)
        + field("Which post", `<select data-rule="mediaId">${option("", t("Any post"), rule.mediaId)}${data.media.map((item) => option(item.id, item.caption.slice(0, 60) || t("No caption"), rule.mediaId)).join("")}</select>`) : "");
  } else if (node.type === "follows") {
    title = "Follows you?";
    body = `<p class="hint">${esc(t("Instagram only says if someone follows you after they have written to you or tapped a button. If it does not say, they take the No path. After a comment, ask with a button first."))}</p>`;
  } else if (node.type === "wait") {
    title = "Wait";
    body = field("How long", `<select data-node-field="hours">${WAITS.map((count) => option(count, hours(count), node.hours)).join("")}</select>`);
  } else {
    title = "Send a message";
    body = field("Message", `<textarea data-node-field="text" rows="4" maxlength="640">${esc(node.text)}</textarea>`)
      + node.buttons.map((button, index) => `<div class="button-edit" data-button="${index}">${field("Button text", `<input data-button-field="label" maxlength="20" value="${esc(button.label)}">`)}${field("When tapped", `<select data-button-field="kind">${option("flow", t("Continues the flow"), button.url === undefined ? "flow" : "link")}${option("link", t("Opens a link"), button.url === undefined ? "flow" : "link")}</select>`)}${button.url === undefined ? "" : field("Link", `<input data-button-field="url" type="url" inputmode="url" placeholder="https://" value="${esc(button.url)}">`)}<button type="button" class="button quiet" data-do="remove-button">${esc(t("Remove button"))}</button></div>`).join("")
      + (node.buttons.length < 3 ? `<button type="button" class="button quiet" data-do="add-button">${esc(t("Add button"))}</button>` : "");
  }
  panel.innerHTML = `<div class="heading"><h2>${esc(t(title))}</h2><button type="button" class="button quiet" data-do="close">${esc(t("Done"))}</button></div>${body}${id === "start" ? "" : `<button type="button" class="button danger" data-do="delete">${esc(t("Delete step"))}</button>`}`;
  panel.hidden = false;
}
panel.addEventListener("input", ({ target }) => {
  const node = flow.nodes[selected], { rule: ruleField, trigger, nodeField, buttonField } = target.dataset;
  let redraw = false;
  if (ruleField) rule[ruleField] = target.value;
  if (trigger) {
    rule.triggers = target.checked ? [...rule.triggers, trigger] : rule.triggers.filter((entry) => entry !== trigger);
    redraw = trigger === "comment";
  }
  if (nodeField) node[nodeField] = nodeField === "hours" ? Number(target.value) : target.value;
  if (buttonField) {
    const button = node.buttons[target.closest("[data-button]").dataset.button];
    if (buttonField !== "kind") button[buttonField] = target.value;
    else {
      // A message with exits has no "after": its wire moves to the first button that continues, and back.
      const before = next(selected, "next");
      if (target.value === "link") button.url = "";
      else delete button.url;
      if (before && target.value === "flow") flow.wires[`${selected}:${button.id}`] = before;
      dropDeadWires();
      redraw = true;
    }
  }
  const keep = target.dataset.trigger;
  update();
  if (redraw) {
    openPanel(selected);
    if (keep) panel.querySelector(`[data-trigger="${keep}"]`).focus();
  }
});
panel.addEventListener("click", ({ target }) => {
  const action = target.closest("[data-do]")?.dataset.do, id = selected, node = flow.nodes[id];
  if (!action) return;
  if (action === "close") return closePanel();
  if (action === "delete") {
    removeStep(id);
    selected = null;
    panel.hidden = true;
    return update();
  }
  if (action === "remove-button") node.buttons.splice(target.closest("[data-button]").dataset.button, 1);
  if (action === "add-button") {
    const button = { id: uid(), label: "" }, before = next(id, "next");
    node.buttons.push(button);
    if (before) flow.wires[`${id}:${button.id}`] = before;
  }
  dropDeadWires();
  update();
  openPanel(id);
  if (action === "add-button") [...panel.querySelectorAll('[data-button-field="label"]')].pop().focus();
});

function tryIt() {
  selected = null;
  panel.innerHTML = `<div class="heading"><h2>${esc(t("How it would look"))}</h2><button type="button" class="button quiet" data-do="close">${esc(t("Close"))}</button></div><div class="talk" aria-live="polite"></div>`;
  panel.hidden = false;
  const talk = panel.querySelector(".talk");
  const add = (kind, text) => {
    const element = document.createElement("div");
    element.className = kind === "aside" ? "aside" : `bubble ${kind}`;
    element.append(Object.assign(document.createElement("p"), { textContent: text }));
    talk.append(element);
    talk.scrollTop = talk.scrollHeight;
    return element;
  };
  add("theirs", rule.keywords.split(",")[0].trim() || "…");
  const go = (id) => {
    const node = flow.nodes[id];
    if (!node) return add("aside", t("End"));
    if (node.type === "wait") {
      add("aside", `${t("Wait")}: ${hours(node.hours)}`);
      return go(next(id, "next"));
    }
    if (node.type === "follows") {
      const choice = add("aside", t("Follows you?"));
      for (const [exit, label] of [["yes", "Follows"], ["no", "Does not follow"]]) {
        const element = Object.assign(document.createElement("button"), { type: "button", className: "bubble-button", textContent: t(label) });
        element.addEventListener("click", () => {
          choice.querySelectorAll("button").forEach((other) => (other.disabled = true));
          go(next(id, exit));
        });
        choice.append(element);
      }
      return;
    }
    const bubble = add("ours", node.text || t("Empty message"));
    for (const button of node.buttons) {
      const taps = button.url === undefined;
      const element = document.createElement(taps ? "button" : "span");
      element.className = "bubble-button";
      element.textContent = button.label || t("Button");
      if (taps) {
        element.type = "button";
        element.addEventListener("click", () => {
          bubble.querySelectorAll("button").forEach((other) => (other.disabled = true));
          add("theirs", button.label);
          go(next(id, button.id));
        });
      }
      bubble.append(element);
    }
    if (exits(node)[0] === "next") go(next(id, "next"));
  };
  go(next("start", "next"));
}

// ---------- pointers: move a card, pull a wire, move the canvas, or pinch ----------
const fingers = new Map();
let action = null;
stage.addEventListener("pointerdown", (event) => {
  if (event.button > 0 || event.target.closest(".menu, .tools, .cut, .flow-note")) return;
  closeMenu();
  fingers.set(event.pointerId, [event.clientX, event.clientY]);
  if (fingers.size === 2) {
    const [a, b] = [...fingers.values()];
    action = { kind: "pinch", distance: Math.hypot(a[0] - b[0], a[1] - b[1]) };
    return;
  }
  const id = event.target.closest(".card")?.dataset.node, exit = event.target.closest("[data-exit]")?.dataset.exit;
  const start = [event.clientX, event.clientY];
  if (exit) action = { kind: "wire", id, exit, start };
  else if (id && !phone) action = { kind: "card", id, start, from: { x: spots[id].x, y: spots[id].y } };
  else action = { kind: "canvas", id, start, from: { ...view } };
});
addEventListener("pointermove", (event) => {
  if (!action || !fingers.has(event.pointerId)) return;
  fingers.set(event.pointerId, [event.clientX, event.clientY]);
  if (action.kind === "pinch") {
    const [a, b] = [...fingers.values()], distance = Math.hypot(a[0] - b[0], a[1] - b[1]), box = stage.getBoundingClientRect();
    zoom(distance / action.distance, (a[0] + b[0]) / 2 - box.left, (a[1] + b[1]) / 2 - box.top);
    action.distance = distance;
    return;
  }
  const dx = event.clientX - action.start[0], dy = event.clientY - action.start[1];
  if (!action.moved && Math.hypot(dx, dy) < 6) return;
  action.moved = true;
  if (action.kind === "canvas") {
    stage.classList.add("moving");
    view.x = action.from.x + dx;
    view.y = action.from.y + dy;
    applyView();
  } else if (action.kind === "card") {
    Object.assign(nodeOf(action.id), { x: Math.round(action.from.x + dx / view.k), y: Math.round(action.from.y + dy / view.k) });
    changed = true;
    place(action.id);
    drawWires();
  } else {
    action.over = document.elementFromPoint(event.clientX, event.clientY)?.closest(".card")?.dataset.node;
    world.querySelectorAll(".card").forEach((element) => element.classList.toggle("target", element.dataset.node === action.over && action.over !== action.id));
    drawWires([outPoint(action.id, action.exit), toWorld(event.clientX, event.clientY)]);
  }
});
function release(event) {
  if (!fingers.delete(event.pointerId) || !action) return;
  const { kind, id, exit, moved, over } = action;
  action = null;
  stage.classList.remove("moving");
  if (event.type === "pointercancel") return render();
  if (kind === "card" && !moved) openPanel(id);
  if (kind === "canvas" && !moved) id ? openPanel(id) : panel.hidden || closePanel();
  if (kind === "wire") {
    if (!moved) return openMenu(id, exit, event.clientX, event.clientY);
    render();
    if (over && over !== id) connect(id, exit, over);
    else if (!over) openMenu(id, exit, event.clientX, event.clientY, toWorld(event.clientX, event.clientY).map(Math.round));
  }
}
addEventListener("pointerup", release);
addEventListener("pointercancel", release);
stage.addEventListener("wheel", (event) => {
  event.preventDefault();
  const box = stage.getBoundingClientRect();
  if (event.ctrlKey || event.metaKey) return zoom(Math.exp(-event.deltaY / 200), event.clientX - box.left, event.clientY - box.top);
  view.x -= event.deltaX;
  view.y -= event.deltaY;
  applyView();
}, { passive: false });
// Keyboard: Tab reaches every card, exit and connection; Enter opens them. detail is 0 only for keys.
stage.addEventListener("click", (event) => {
  const cut = event.target.closest("[data-cut]")?.dataset.cut;
  if (cut) {
    delete flow.wires[cut];
    return update();
  }
  if (event.detail) return;
  const id = event.target.closest(".card")?.dataset.node, exit = event.target.closest("[data-exit]");
  if (exit) {
    const box = exit.getBoundingClientRect();
    openMenu(id, exit.dataset.exit, box.left, box.bottom);
  } else if (id) {
    openPanel(id);
    panel.querySelector("input, textarea, select").focus();
  }
});
addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (menu) closeMenu();
  else if (!panel.hidden) closePanel();
});

$("zoom-in").addEventListener("click", () => zoom(1.2));
$("zoom-out").addEventListener("click", () => zoom(1 / 1.2));
$("fit").addEventListener("click", fit);
$("tidy").addEventListener("click", () => {
  for (const [id, spot] of Object.entries(arrange())) Object.assign(nodeOf(id), { x: Math.round(spot.x), y: Math.round(spot.y) });
  update();
  fit();
});
$("try").addEventListener("click", tryIt);
let width = innerWidth;
addEventListener("resize", () => {
  if (innerWidth === width) return; // the phone keyboard changes only the height
  width = innerWidth;
  render();
  fit();
});
addEventListener("beforeunload", (event) => {
  if (changed) event.preventDefault();
});

form.addEventListener("submit", (event) => {
  const [first] = Object.entries(check()).filter(([, problem]) => problem.error);
  if (first || !rule.keywords.trim() || !rule.triggers.length) {
    event.preventDefault();
    note(t("The flow was not saved. Fix the steps marked in red."));
    return openPanel(first?.[0] ?? "start");
  }
  const values = { keywords: rule.keywords, publicReply: rule.publicReply, mediaId: rule.mediaId, flow: JSON.stringify(flow) };
  form.querySelectorAll("[type=hidden]").forEach((input) => input.remove());
  for (const [name, value] of [...Object.entries(values), ...rule.triggers.map((trigger) => ["triggers", trigger])]) {
    form.append(Object.assign(document.createElement("input"), { type: "hidden", name, value: value ?? "" }));
  }
  changed = false;
});

document.documentElement.classList.add("flow-ready");
render();
if (data.arrange) $("tidy").click(), (changed = Boolean(data.unsaved));
fit();
if (data.error) note(t(data.error), true);
