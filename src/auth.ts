import { type BetterAuthPlugin, betterAuth } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import * as z from "zod";
import { safeEqual } from "./crypto";
import type { Env } from "./store";

// One owner per install. ADMIN_PASSWORD, chosen when deploying, proves who that is: it creates the account the
// first time and recovers it later, so no email service is needed and a fresh install cannot be claimed by a stranger.
const owner = (env: Env) => ({
  id: "owner",
  rateLimit: [{ pathMatcher: (path: string) => path === "/owner/claim", window: 60, max: 5 }],
  endpoints: {
    claimOwner: createAuthEndpoint(
      "/owner/claim",
      { method: "POST", body: z.object({ code: z.string().max(200), email: z.email().max(200), password: z.string().min(12).max(128) }) },
      async (ctx) => {
        if (!(await safeEqual(ctx.body.code, env.ADMIN_PASSWORD))) throw new APIError("UNAUTHORIZED", { message: "Wrong admin password" });
        const { internalAdapter, password } = ctx.context;
        const email = ctx.body.email.toLowerCase();
        const hash = await password.hash(ctx.body.password);
        const [current] = await internalAdapter.listUsers(1);
        if (current) await internalAdapter.updateUser(current.id, { email });
        const user = current ?? (await internalAdapter.createUser({ email, name: "Owner", emailVerified: true }, { method: "email-password" }));
        // Checked apart from the user: D1 has no transactions here, so a first try may have stopped halfway.
        const hasPassword = (await internalAdapter.findAccounts(user.id)).some((account) => account.providerId === "credential");
        if (hasPassword) await internalAdapter.updatePassword(user.id, hash);
        else await internalAdapter.linkAccount({ userId: user.id, accountId: user.id, providerId: "credential", password: hash });
        // Last, so a session opened with the old password during the change ends too.
        // ponytail: one opened in the same milliseconds can survive. Recover again, or sign out from it, to end it.
        await internalAdapter.deleteUserSessions(user.id);
        return ctx.json({ ok: true });
      },
    ),
  },
}) satisfies BetterAuthPlugin;

// Kept between requests: a new instance checks the database schema again on its first query.
const instances = new WeakMap<Env, { key: string; auth: ReturnType<typeof build> }>();
export function createAuth(env: Env, origin: string) {
  const key = [origin, env.ENCRYPTION_KEY, env.ADMIN_PASSWORD].join("\n");
  let saved = instances.get(env);
  if (saved?.key !== key) instances.set(env, (saved = { key, auth: build(env, origin) }));
  return saved.auth;
}

const build = (env: Env, origin: string) =>
  betterAuth({
    baseURL: origin,
    // Its own secret, so sessions and the stored Instagram token never share a key.
    secret: `keyreply-sessions:${env.ENCRYPTION_KEY}`,
    database: env.DB,
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12 },
    session: { expiresIn: 60 * 60 * 24 * 30 },
    rateLimit: { enabled: true, storage: "database", customRules: { "/sign-in/email": { window: 60, max: 5 } } },
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },
    telemetry: { enabled: false },
    plugins: [owner(env)],
  });

export const hasOwner = async (env: Env) => Boolean(await env.DB.prepare('SELECT 1 FROM "user" LIMIT 1').first());

// Lets plain HTML forms use Better Auth's own endpoints, with its rate limits and origin checks.
export function authPost(env: Env, request: Request, path: string, body: Record<string, unknown>): Promise<Response> {
  const { origin } = new URL(request.url);
  const headers = new Headers({ "Content-Type": "application/json", Origin: origin });
  for (const name of ["cookie", "user-agent", "cf-connecting-ip"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return createAuth(env, origin).handler(new Request(`${origin}/api/auth${path}`, { method: "POST", headers, body: JSON.stringify(body) }));
}
