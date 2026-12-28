// Installs KeyReply on the person's Cloudflare account in one go. Safe to run again: it continues where it stopped.
// Made to be run by an AI agent, so it never prints a password or a key.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const flag = (name: string) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.split("=")[1];
const say = (text: string) => console.log(text);
function stop(text: string): never {
  console.error(`\nSTOPPED: ${text}`);
  process.exit(1);
}

const command = process.env.KEYREPLY_WRANGLER ? [process.env.KEYREPLY_WRANGLER] : ["bunx", "wrangler"];
async function wrangler(args: string[], show = false) {
  const env = { ...process.env, WRANGLER_HIDE_BANNER: "true", ...(show ? {} : { CI: "1" }) };
  const run = Bun.spawn([...command, ...args], { env, stdin: "inherit", stdout: show ? "inherit" : "pipe", stderr: show ? "inherit" : "pipe" });
  const [out, err] = show ? ["", ""] : await Promise.all([new Response(run.stdout as ReadableStream).text(), new Response(run.stderr as ReadableStream).text()]);
  return { ok: (await run.exited) === 0, out, text: out + err };
}

// .env keeps the address and the admin password, for `bun run kr` and for the owner.
const readEnv = () => Object.fromEntries((existsSync(".env") ? readFileSync(".env", "utf8") : "").split("\n").map((line) => line.match(/^(\w+)=(.*)$/)).filter(Boolean).map((m) => [m![1], m![2]]));
function writeEnv(values: Record<string, string>) {
  const all = { ...readEnv(), ...values };
  writeFileSync(".env", Object.entries(all).map(([key, value]) => `${key}=${value}\n`).join(""), { mode: 0o600 });
  chmodSync(".env", 0o600);
}
const random = (length: number, alphabet = "abcdefghjkmnpqrstuvwxyz23456789") =>
  Array.from(crypto.getRandomValues(new Uint32Array(length)), (n) => alphabet[n % alphabet.length]).join("");

// 1. Cloudflare sign-in
const account = async () => JSON.parse((await wrangler(["whoami", "--json"])).out || "{}") as { loggedIn?: boolean; accounts?: { id: string; name: string }[] };
let who = await account().catch(() => ({}) as Awaited<ReturnType<typeof account>>);
if (!who.loggedIn) {
  say("Opening Cloudflare in the browser. Sign in, or create a free account, and choose Allow.");
  await wrangler(["login"], true);
  who = await account();
  if (!who.loggedIn) stop("Cloudflare is not signed in yet. Run this again and choose Allow in the browser.");
}
if ((who.accounts?.length ?? 0) > 1 && !process.env.CLOUDFLARE_ACCOUNT_ID) {
  const wanted = flag("account");
  if (!who.accounts!.some((one) => one.id === wanted)) {
    stop(`This sign-in has several Cloudflare accounts. Ask which one, then run again with --account=<id>:\n${who.accounts!.map((one) => `  ${one.id}  ${one.name}`).join("\n")}`);
  }
  process.env.CLOUDFLARE_ACCOUNT_ID = wanted;
}
say("ok  Cloudflare is signed in");

// 2. Name. Never take over a Worker that is not ours.
let config = readFileSync("wrangler.jsonc", "utf8");
const current = config.match(/"name": "([\w-]+)"/)![1];
const name = flag("name") ?? current;
if (!/^[a-z][a-z0-9-]{1,40}$/.test(name)) stop("Use only lowercase letters, numbers and dashes in the name.");
if (name !== current) {
  if (readEnv().KEYREPLY_URL) stop(`This folder already belongs to the install "${current}". Use another folder for a second one.`);
  config = config.replaceAll(`"${current}"`, `"${name}"`).replaceAll(`"${current}-send"`, `"${name}-send"`);
  writeFileSync("wrangler.jsonc", config);
}
const saved = readEnv();
const secrets = await wrangler(["secret", "list", "--name", name]);
const exists = secrets.ok;
if (exists && !saved.KEYREPLY_PASSWORD) stop(`There is already a Worker called "${name}" in this account. If it is not part of this install, run again with --name=${name}-2`);

// 3. Deploy with its secrets
const password = saved.KEYREPLY_PASSWORD ?? [random(5), random(5), random(5), random(5)].join("-");
writeEnv({ KEYREPLY_PASSWORD: password });
const missing = ["ADMIN_PASSWORD", "ENCRYPTION_KEY"].filter((key) => !secrets.out.includes(`"${key}"`));
const folder = mkdtempSync(join(tmpdir(), "keyreply-"));
let deployed;
try {
  const file = join(folder, "secrets.json");
  const values: Record<string, string> = { ADMIN_PASSWORD: password, ENCRYPTION_KEY: random(48) };
  writeFileSync(file, JSON.stringify(Object.fromEntries(missing.map((key) => [key, values[key]]))), { mode: 0o600 });
  say("... Creating the Worker, its database and its queue. This takes about a minute.");
  deployed = await wrangler(["deploy", ...(missing.length ? ["--secrets-file", file] : [])]);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
if (!deployed.ok) {
  if (/workers\.dev subdomain|register a workers\.dev/i.test(deployed.text)) stop("This Cloudflare account has no workers.dev address yet. Open dash.cloudflare.com, Workers & Pages, choose a name there, and run this again.");
  if (/verif/i.test(deployed.text) && /email/i.test(deployed.text)) stop("Cloudflare needs the account's email verified. Open the email it sent, then run this again.");
  stop(`Cloudflare refused the deploy:\n${deployed.text.trim().split("\n").slice(-12).join("\n")}`);
}
const migrated = await wrangler(["d1", "migrations", "apply", "DB", "--remote"]);
if (!migrated.ok) stop(`The Worker is up, but its tables were not created. Run this again.\n${migrated.text.trim().split("\n").slice(-8).join("\n")}`);
const url = deployed.text.match(/https:\/\/[\w.-]+\.workers\.dev/)?.[0] ?? saved.KEYREPLY_URL;
if (!url) stop("Deployed, but Cloudflare did not show the address. Open dash.cloudflare.com, Workers & Pages, to find it, and add KEYREPLY_URL to .env.");
writeEnv({ KEYREPLY_URL: url });
say(`ok  KeyReply is running at ${url}`);

// 4. Hand over to the person
if (!process.env.KEYREPLY_WRANGLER) {
  for (let tries = 0; tries < 30 && !(await fetch(`${url}/privacy`).then((r) => r.ok, () => false)); tries++) await Bun.sleep(2000);
  const [copy, open] = { darwin: [["pbcopy"], ["open"]], win32: [["clip"], ["cmd", "/c", "start"]] }[process.platform as string] ?? [["xclip", "-selection", "clipboard"], ["xdg-open"]];
  let copied = false;
  try {
    copied = (await Bun.spawn(copy, { stdin: new Blob([password]) }).exited) === 0;
    Bun.spawn([...open, `${url}/welcome`], { stdout: "ignore", stderr: "ignore" });
  } catch {
    // No clipboard or browser here: the instructions below still work.
  }
  say(copied ? "ok  The admin password is on the clipboard" : "The admin password is in the .env file of this folder, after KEYREPLY_PASSWORD=");
}
say(`
Next, the person does this in the browser (${url}/welcome):
  1. Paste the admin password. It is also in the .env file, after KEYREPLY_PASSWORD=
  2. Write their email and a new password, and choose Create account.
Then continue with the Setup page to connect Instagram.`);
