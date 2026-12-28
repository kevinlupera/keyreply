import type { Context } from "hono";
import { signLink, validLink } from "./crypto";
import { type Env, getSetting } from "./store";

// Off until the owner turns it on in Setup. Holds the address links go through: the queue does not know its own.
export const linkOrigin = (env: Env) => getSetting(env, "link_origin");

// The destination travels in the link, signed, so it keeps working after its row is deleted at 30 days and nobody
// can use this address to send people somewhere else.
export async function countedLink(env: Env, origin: string, sendId: number, url: string): Promise<string> {
  return `${origin}/l/${sendId}/${await signLink(env.ENCRYPTION_KEY, sendId, url)}?u=${encodeURIComponent(url)}`;
}

// Instagram opens every link to build its preview. "CUBOT" is a phone.
const ROBOT = /facebookexternalhit|facebookcatalog|meta-external|crawler|spider|(?<!cu)bot\b/i;

export async function openLink(c: Context<{ Bindings: Env }>): Promise<Response> {
  const sendId = Number(c.req.param("id")), url = c.req.query("u") ?? "";
  // Without a key anyone could sign.
  if ((c.env.ENCRYPTION_KEY ?? "").length < 32 || !(await validLink(c.env.ENCRYPTION_KEY, sendId, url, c.req.param("signature") ?? ""))) return c.text("This link is not valid.", 404);
  if (c.req.raw.method === "GET" && !ROBOT.test(c.req.header("user-agent") ?? "")) {
    try {
      await c.env.DB.prepare("UPDATE sends SET clicked_at = ? WHERE id = ? AND clicked_at = 0").bind(Date.now(), sendId).run();
    } catch (error) {
      console.error(error); // the person still gets where they were going
    }
  }
  c.header("Cache-Control", "no-store");
  return c.redirect(new URL(url).href);
}
