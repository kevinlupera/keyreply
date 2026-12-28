// Manage a running KeyReply from the terminal. Bun loads KEYREPLY_URL and KEYREPLY_PASSWORD from .env.
// Never prints the password.
const [area = "help", action, ...rest] = process.argv.slice(2);

const HELP = `Usage: bun run kr <command>

  doctor                      what works, what does not, and what to do
  activity                    the last 100 replies
  media                       recent posts and their ids
  rules list
  rules add '<json>'          {"triggers":["comment"],"keywords":["guide"],"message":"Here it is"}
  rules update <id> '<json>'  only the fields to change, for example {"enabled":false}
  rules delete <id>

Rule fields: triggers (comment, message, story), keywords ("*" matches anything), message,
buttonTitle + buttonUrl (https), publicReply, mediaId (one post), enabled.
Needs KEYREPLY_URL and KEYREPLY_PASSWORD in .env.`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function call(method: string, path: string, body?: unknown): Promise<any> {
  const { KEYREPLY_URL: base, KEYREPLY_PASSWORD: password } = process.env;
  if (!base || !password) fail("Not installed from this folder yet: .env has no KEYREPLY_URL or KEYREPLY_PASSWORD. Run: bun run setup");
  // The password travels with every request.
  if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(base)) fail("KEYREPLY_URL must start with https://");
  const response = await fetch(new URL(`/api${path}`, base), {
    method,
    headers: { Authorization: `Basic ${btoa(`admin:${password}`)}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error",
  }).catch(() => fail(`Could not reach ${base}`));
  if (response.status === 401) fail("Wrong password. KEYREPLY_PASSWORD in .env must be the ADMIN_PASSWORD from Cloudflare.");
  if (response.status === 503) fail("The Worker is missing ADMIN_PASSWORD or ENCRYPTION_KEY. Open its address for instructions.");
  const data = await response.json().catch(() => null);
  if (!response.ok) fail(JSON.stringify(data ?? { error: `HTTP ${response.status}` }, null, 2));
  return data;
}

function readJson(text: string | undefined): unknown {
  try {
    return JSON.parse(text ?? "");
  } catch {
    fail("The rule must be valid JSON in single quotes. See: bun run kr help");
  }
}
const show = (value: unknown) => console.log(JSON.stringify(value, null, 2));

async function doctor() {
  const status = await call("GET", "/status");
  const rules = await call("GET", "/rules");
  const active = rules.filter((rule: any) => rule.enabled).length;
  const checks: [boolean, string, string][] = [
    [status.connected, `Connected${status.account ? ` as @${status.account}` : ""}`, "Open /setup and connect Instagram."],
    [!status.problem, "Instagram accepts the token", `${status.problem} Generate a new token and connect again in /setup.`],
    [Boolean(status.lastEventAt), `Instagram sends events (last: ${status.lastEventAt})`, "Nothing has arrived yet. Publish the Meta app, accept the tester invite with the business account, keep the account public, and test from another account."],
    [active > 0, `${active} active rule(s)`, "Add a rule, or turn one on."],
    [!status.sends.waiting, "No replies waiting", `${status.sends.waiting} waiting because Instagram asked to slow down. They go out on their own.`],
  ];
  for (const [ok, good, bad] of checks) console.log(ok ? `ok    ${good}` : `check ${bad}`);
  console.log("sends", JSON.stringify(status.sends));
}

switch (`${area} ${action ?? ""}`.trim()) {
  case "doctor": await doctor(); break;
  case "activity": show(await call("GET", "/activity")); break;
  case "media": show(await call("GET", "/media")); break;
  case "rules list": show(await call("GET", "/rules")); break;
  case "rules add": show(await call("POST", "/rules", readJson(rest[0]))); break;
  case "rules update": show(await call("PATCH", `/rules/${Number(rest[0])}`, readJson(rest[1]))); break;
  case "rules delete": show(await call("DELETE", `/rules/${Number(rest[0])}`)); break;
  default: console.log(HELP); if (area !== "help") process.exitCode = 1;
}
