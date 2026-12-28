// Records the real panel building a flow and then showing its numbers. Needs Chrome and ffmpeg.
// Run: bun record.ts <folder with the main branch> <en|es>. Writes demo-<lang>.gif, .mp4 and .webp (the last frame).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [main, lang] = [Bun.argv[2]!, Bun.argv[3] === "es" ? "es" : "en"];
const out = import.meta.dir;
const { setup, ORIGIN } = await import(join(main, "test/helpers.ts"));
const realFetch = globalThis.fetch; // setup() replaces it, and Chrome is reached through the real one
const t = await setup();
const instagram = globalThis.fetch;
const [WIDTH, HEIGHT] = [1000, 600];

const x = {
  en: { word: "guide", ask: "Which guide do you want?", a: "V60", b: "French press", sayA: "Here is the V60 guide", sayB: "Here is the press guide", open: "Open guide",
    c: ["Pick the word people will comment", "Ask something, with buttons", "Send a different answer for each button", "Save it, and it starts replying", "30 days later (sample data)", "See how many tapped and opened your link"] },
  es: { word: "guia", ask: "¿Qué guía quiere?", a: "V60", b: "Prensa francesa", sayA: "Aquí está la guía de V60", sayB: "Aquí está la guía de prensa", open: "Abrir guía",
    c: ["Elija la palabra que van a comentar", "Pregunte algo, con botones", "Envíe una respuesta distinta por botón", "Guarde, y empieza a responder", "30 días después (datos de ejemplo)", "Vea cuántos tocaron y abrieron su enlace"] },
}[lang];

// The panel, signed in, with Instagram simulated by the project's own test helpers.
await t.admin("/");
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request) {
  const url = new URL(request.url), file = Bun.file(join(main, "public", url.pathname));
  if (url.pathname !== "/" && (await file.exists())) return new Response(file);
  const post = request.method === "POST";
  return t.request(url.pathname + url.search, {
    method: request.method, body: post ? await request.text() : undefined,
    headers: { Cookie: t.cookie, "Accept-Language": lang, ...(post ? { Origin: ORIGIN, "Sec-Fetch-Site": "same-origin", "Content-Type": request.headers.get("content-type")! } : {}) },
  });
} });
function thirtyDays() {
  const { wires } = JSON.parse((t.sqlite.query("SELECT flow FROM rules WHERE id = 1").get() as any).flow);
  const ask = wires["start:next"], [toA, toB] = Object.entries(wires).filter(([key]) => key.startsWith(`${ask}:`)) as [string, string][];
  const add = (person: number, node: string, via: string | null, clicked: number | null) => t.sqlite.query(
    "INSERT INTO sends (event_id, rule_id, kind, person_id, node, via, status, clicked_at, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?, 'sent', ?, ?, 0)",
  ).run(crypto.randomUUID(), via ? "tap" : "comment", `p${person}`, node, via, clicked, Date.now());
  for (let i = 0; i < 412; i++) {
    add(i, ask, null, null);
    if (i < 231) add(i, toA![1], toA![0], i < 164 ? 1 : 0);
    else if (i < 349) add(i, toB![1], toB![0], i < 302 ? 1 : 0);
  }
}

// Chrome, through its own protocol.
const temp = mkdtempSync(join(tmpdir(), "keyreply-demo-"));
const chrome = Bun.spawn(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${temp}/profile`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stderr: "pipe", stdout: "ignore" });
let log = "";
for await (const chunk of chrome.stderr) if (/ws:\/\/\S+/.test((log += new TextDecoder().decode(chunk)))) break;
const port = new URL(log.match(/ws:\/\/\S+/)![0]).port;
globalThis.fetch = realFetch;
const target = ((await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as any[]).find((entry) => entry.type === "page");
globalThis.fetch = instagram;
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ready) => (socket.onopen = ready));
const waiting = new Map<number, (message: any) => void>();
socket.onmessage = ({ data }) => { const message = JSON.parse(String(data)); waiting.get(message.id)?.(message); };
let id = 0;
const send = (method: string, params = {}) => new Promise<any>((resolve, reject) => {
  waiting.set(++id, (message) => (message.error ? reject(new Error(`${method}: ${message.error.message}`)) : resolve(message.result)));
  socket.send(JSON.stringify({ id, method, params }));
});
const run = async (code: string) => {
  const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `(() => { ${code} })()`, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? code);
  return result.value;
};
await send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: 2, mobile: false });

const frames: string[] = [];
let mouse = [WIDTH * 0.72, HEIGHT * 0.8], caption = "", pace = 0.8;
async function shot(milliseconds: number) {
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  const name = `${String(frames.length).padStart(4, "0")}.png`;
  writeFileSync(join(temp, name), Buffer.from(data, "base64"));
  frames.push(`file '${name}'\nduration ${(Math.max(30, milliseconds * pace) / 1000).toFixed(3)}`);
}
const dress = () => run(`
  let pointer = document.getElementById("demo-pointer"), text = document.getElementById("demo-text");
  if (!pointer) {
    pointer = document.createElement("div");
    pointer.id = "demo-pointer";
    pointer.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30"><path fill="#fff" stroke="#14213d" stroke-width="2.5" stroke-linejoin="round" d="M3 2.500v21l5.500-5 4 9 4.500-2-4-8.500h7.500z"/></svg>';
    pointer.style.cssText = "position:fixed;z-index:99;pointer-events:none;transform-origin:0 0";
    text = document.createElement("p");
    text.id = "demo-text";
    text.style.cssText = "position:fixed;z-index:98;left:20px;bottom:20px;margin:0;padding:10px 20px 11px;border-radius:14px;background:#14213d;color:#fff;font:700 22px/1.25 ui-rounded,system-ui;pointer-events:none";
    document.body.append(pointer, text);
  }
  pointer.style.left = "${mouse[0]}px"; pointer.style.top = "${mouse[1]}px";
  text.textContent = ${JSON.stringify(caption)}; text.hidden = !text.textContent;`);
const open = async (path: string) => {
  await send("Page.navigate", { url: server.url.origin + path });
  await settle();
};
const settle = async () => {
  await Bun.sleep(700);
  await dress();
};
const say = async (text: string) => { caption = text; await dress(); };
async function moveTo(spot: string, at = 0.5) {
  const point = await run(`const e = ${spot}; if (!e) return null; e.scrollIntoView({ block: "nearest" }); const b = e.getBoundingClientRect(); return [b.left + b.width * ${at}, b.top + b.height / 2];`);
  if (!point) throw new Error(`Nothing at ${spot}`);
  const from = mouse, steps = Math.max(3, Math.min(6, Math.round(Math.hypot(point[0] - from[0], point[1] - from[1]) / 80)));
  for (let step = 1; step <= steps; step++) {
    const k = step / steps, ease = k * k * (3 - 2 * k);
    mouse = [from[0] + (point[0] - from[0]) * ease, from[1] + (point[1] - from[1]) * ease];
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: mouse[0], y: mouse[1] });
    await dress();
    await shot(40);
  }
}
async function click(spot: string, after = 220, at = 0.5) {
  await moveTo(spot, at);
  await run(`document.getElementById("demo-pointer").style.scale = "0.8"`);
  await shot(70);
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: mouse[0], y: mouse[1], button: "left", clickCount: 1 });
  await run(`const p = document.getElementById("demo-pointer"); if (p) p.style.scale = "1"`);
  if (after) await shot(after);
}
async function type(spot: string, text: string, chunk = 3) {
  await click(spot, 60, 0.3);
  for (let i = 0; i < text.length; i += chunk) {
    await send("Input.insertText", { text: text.slice(i, i + chunk) });
    await shot(60);
  }
  await shot(180);
}
const $ = (css: string) => `document.querySelector(${JSON.stringify(css)})`;
const last = (css: string) => `[...document.querySelectorAll(${JSON.stringify(css)})].at(-1)`;
const done = () => click($('[data-do="close"]'));
const card = (text: string) => `[...document.querySelectorAll(".card")].find((c) => c.textContent.includes(${JSON.stringify(text)}))`;

try {
  await open("/flows/new");
  caption = x.c[0]!;
  await dress();
  await shot(900);
  await click($('[data-node="start"] .card-body'));
  await type($('[data-rule="keywords"]'), x.word, 1);
  await done();

  await say(x.c[1]!);
  await click($('[data-node="first"] .card-body'));
  await type($('[data-node-field="text"]'), x.ask);
  for (const label of [x.a, x.b]) {
    await click($('[data-do="add-button"]'), 100);
    await type(last('[data-button-field="label"]'), label, 2);
  }
  await done();

  await say(x.c[2]!);
  for (const [index, text] of [x.sayA, x.sayB].entries()) {
    if (index) pace = 0.5; // they have seen it once
    await click(`document.querySelectorAll('[data-node="first"] [data-exit]')[${index}]`);
    await click($('[data-add="message"]'));
    await type($('[data-node-field="text"]'), text, index ? 8 : 4);
    await click($('[data-do="add-button"]'), 100);
    await type(last('[data-button-field="label"]'), x.open, index ? 10 : 4);
    // The browser draws a select's menu outside the page, where it cannot be recorded.
    await run(`const s = ${last('[data-button-field="kind"]')}; s.value = "link"; s.dispatchEvent(new Event("input", { bubbles: true }));`);
    await shot(200);
    await type(last('[data-button-field="url"]'), "https://yourbrand.com/" + (index ? "press" : "v60"), index ? 15 : 8);
    await done();
    await click($("#tidy"), 500);
  }
  await shot(500);

  pace = 1;
  await say(x.c[3]!);
  await click("[...document.querySelectorAll('.flow-top button')].at(-1)", 0);
  await settle();
  await shot(1300);
  if (!(t.sqlite.query("SELECT flow FROM rules WHERE id = 1").get() as any)?.flow) throw new Error("The flow was not saved");

  thirtyDays();
  caption = x.c[4]!;
  await open("/rules/1");
  await run(`document.getElementById("tidy").click()`); // with their numbers the cards are taller
  await shot(2200);
  await say(x.c[5]!);
  await click($('[data-node="start"] .card-body'), 3200);
  const still = await send("Page.captureScreenshot", { format: "webp", quality: 85 });
  writeFileSync(join(out, `demo-${lang}.webp`), Buffer.from(still.data, "base64"));
  frames.push(frames.at(-1)!.split("\n")[0]!); // ffmpeg ignores the last duration without this
  writeFileSync(join(temp, "frames.txt"), frames.join("\n"));

  const ffmpeg = async (...args: string[]) => {
    const process = Bun.spawn(["ffmpeg", "-y", "-v", "error", ...args], { cwd: temp, stderr: "inherit" });
    if (await process.exited) throw new Error("ffmpeg failed");
  };
  const input = ["-f", "concat", "-i", "frames.txt"];
  await Promise.all([
    ffmpeg(...input, "-vf", `scale=${WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, "-fps_mode", "vfr", join(out, `demo-${lang}.gif`)),
    ffmpeg(...input, "-vf", "fps=25,format=yuv420p", "-c:v", "libx264", "-crf", "24", "-preset", "slow", "-tune", "animation", "-movflags", "+faststart", join(out, `demo-${lang}.mp4`)),
  ]);
  console.log(lang, frames.length, "frames");
} finally {
  chrome.kill();
  await chrome.exited;
  server.stop(true);
  rmSync(temp, { recursive: true, force: true });
}
process.exit(0);
