import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Runs the real script in a temporary folder with a stand-in for Wrangler that records what it was asked to do.
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kr-setup-"));
  cpSync("scripts", join(dir, "scripts"), { recursive: true });
  cpSync("wrangler.jsonc", join(dir, "wrangler.jsonc"));
  writeFileSync(join(dir, "accounts"), JSON.stringify([{ id: "a1", name: "Mine" }]));
  writeFileSync(join(dir, "wrangler"), `#!/bin/sh
echo "$*" | sed 's#--secrets-file .*#--secrets-file#' >> calls
case "$1" in
  whoami) if [ -f signedout ]; then echo '{"loggedIn":false}'; else echo "{\\"loggedIn\\":true,\\"accounts\\":$(cat accounts)}"; fi;;
  login) rm -f signedout;;
  secret) [ -f secrets ] && cat secrets || { echo "This Worker does not exist" >&2; exit 1; };;
  deploy) if [ -f fail ]; then cat fail >&2; exit 1; fi
    if [ -n "$3" ]; then cp "$3" uploaded; echo '[{"name":"ADMIN_PASSWORD"},{"name":"ENCRYPTION_KEY"}]' > secrets; fi
    echo "https://demo.me.workers.dev";;
esac`);
  chmodSync(join(dir, "wrangler"), 0o755);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string) => readFileSync(join(dir, name), "utf8");
const run = (...args: string[]) => {
  const { CLOUDFLARE_ACCOUNT_ID, KEYREPLY_URL, KEYREPLY_PASSWORD, ...env } = process.env;
  const result = Bun.spawnSync(["bun", "scripts/setup.ts", ...args], { cwd: dir, env: { ...env, KEYREPLY_WRANGLER: join(dir, "wrangler") } });
  return { code: result.exitCode, text: result.stdout.toString() + result.stderr.toString() };
};

test("installs, keeps the secrets out of the output, and can run again without changing them", () => {
  const first = run();
  expect(first.code).toBe(0);
  const { ADMIN_PASSWORD, ENCRYPTION_KEY } = JSON.parse(file("uploaded"));
  expect(ADMIN_PASSWORD.length).toBeGreaterThanOrEqual(20);
  expect(ENCRYPTION_KEY.length).toBeGreaterThanOrEqual(32);
  expect(file(".env")).toBe(`KEYREPLY_PASSWORD=${ADMIN_PASSWORD}\nKEYREPLY_URL=https://demo.me.workers.dev\n`);
  expect(statSync(join(dir, ".env")).mode & 0o777).toBe(0o600);
  for (const secret of [ADMIN_PASSWORD, ENCRYPTION_KEY]) expect(first.text).not.toContain(secret);
  expect(file("calls")).toContain("d1 migrations apply DB --remote");

  rmSync(join(dir, "uploaded"));
  const env = file(".env");
  expect(run().code).toBe(0);
  expect(existsSync(join(dir, "uploaded"))).toBe(false); // secrets already there: not replaced
  expect(file(".env")).toBe(env);
});
test("signs in when needed", () => {
  writeFileSync(join(dir, "signedout"), "");
  expect(run().code).toBe(0);
  expect(file("calls")).toContain("login");
});
test("never takes over a Worker that is not part of this install", () => {
  writeFileSync(join(dir, "secrets"), "[]");
  const result = run();
  expect(result.code).toBe(1);
  expect(result.text).toContain("--name=keyreply-2");
  expect(file("calls")).not.toContain("deploy");
});
test("another name renames the Worker, the database and the queue", () => {
  expect(run("--name=shop-replies").code).toBe(0);
  const config = file("wrangler.jsonc");
  expect(config.match(/"shop-replies"/g)).toHaveLength(2);
  expect(config.match(/"shop-replies-send"/g)).toHaveLength(2);
  expect(config).not.toContain('"keyreply');
  expect(run("--name=other").text).toContain("already belongs");
});
test("asks which account when there are several", () => {
  writeFileSync(join(dir, "accounts"), JSON.stringify([{ id: "a1", name: "Mine" }, { id: "b2", name: "Work" }]));
  expect(run().text).toContain("b2  Work");
  expect(run("--account=b2").code).toBe(0);
});
test("explains a refused deploy and can continue later", () => {
  writeFileSync(join(dir, "fail"), "You need to register a workers.dev subdomain before publishing");
  expect(run().text).toContain("choose a name there");
  rmSync(join(dir, "fail"));
  expect(run().code).toBe(0);
});
