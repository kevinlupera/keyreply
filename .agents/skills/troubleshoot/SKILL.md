---
name: troubleshoot
description: Find out why KeyReply did not answer, answered late or stopped. Use when someone says "it doesn't reply", "the DM never arrived", "it stopped working", "no responde" or sees Waiting, Failed or Not confirmed in Activity.
---

# Troubleshoot

Start with `bun run kr doctor` and `bun run kr activity` (or the Setup and Activity pages). Find where it stopped before changing anything.

If Meta's MCP server is connected (`https://mcp.facebook.com/devtools`, see step 3 of `INSTALL.md`), it answers part of this without asking the person to look around Meta's site. Find the app with `devtools_app_list`, then:

| Question | Tool |
| --- | --- |
| Is the app published? | `devtools_app`, `basic_settings`: `is_live` |
| Does Instagram know where to send events? | `devtools_webhook_list`, `list_subscriptions`: `instagram`, with the address ending in `/webhook` |
| Did Meta restrict the app? | `devtools_compliance`, `status` |
| Is it near a limit? | `devtools_api_usage`, `rate_limits` |

It cannot see the tester invite or the access token.

## Nothing in Activity

Instagram did not send the event, or no rule matched.

**"Instagram sends events" fails.** Check in this order:

1. The Meta app is **published**. In development mode only people with a role on the app get answers.
2. The Instagram account is **public**.
3. The **business** account accepted the Instagram tester invite: instagram.com, Settings, Website permissions, Apps and websites, Tester invites. Without it comments can work while DMs never arrive, with no error anywhere.
4. The test came from **another** account. The account never answers itself.
5. Connect again in Setup. This sets the webhook again and is safe.

**Events arrive, but no reply.** Check the rule: is it on, does it listen in that place, is it limited to another post, is the keyword a whole word? The same person gets a comment reply once a day per rule: use Reset history.

## Reading Activity

| Status | Meaning | What to do |
| --- | --- | --- |
| Sent | Instagram confirmed it | Look in message requests, on the phone |
| Waiting | Instagram asked to slow down | Nothing. It retries on its own, for up to 3 days for comments and 1 day for messages |
| Not confirmed | Instagram gave no clear answer | Check the inbox. It is not sent again on purpose, to avoid duplicates |
| Failed | The reason is next to it | See below |

- **Rejected token**: generate a new one and connect again in Setup. KeyReply also checks the token every hour and shows this warning at the top of the panel.
- **"not the thread owner"**: another tool, such as ManyChat, controls that conversation. Disconnect it from the account.
- **Many Waiting on a viral post**: Instagram limits new conversations per account. Other projects have reported it after about 100 in an hour. Nothing is lost inside the retry window.

## Connecting fails

| Message | Cause |
| --- | --- |
| Do not belong to the same app | The secret came from another app, or it is the Instagram app secret instead of App settings, Basic |
| Does not include an Instagram account | Add `business_management` to the configuration, then generate a new token |
| Could not reach this address | A new `workers.dev` address can take a minute |

## Cannot sign in

- **Forgot the password**: "I forgot my password" on the sign-in page. It asks for `ADMIN_PASSWORD`.
- **Lost `ADMIN_PASSWORD` too**: set a new one in Cloudflare (this Worker, Settings, Variables and Secrets), then use the same page.
- **Too many attempts**: wait a minute.

## Still stuck

`bunx wrangler tail` shows live errors. It never shows what people write. When reporting a problem, share the output of `doctor`, never `.env`.
