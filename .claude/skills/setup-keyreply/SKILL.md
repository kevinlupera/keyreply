---
name: setup-keyreply
description: Install KeyReply on Cloudflare and connect an Instagram account, from nothing to the first automatic reply. Use when someone says "set this up", "install it", "deploy this", "connect my Instagram", "instala esto" or needs help with the Meta app. Not for writing rules (manage-rules) or for an install that used to work (troubleshoot).
---

# Set up KeyReply

Goal: another Instagram account writes a keyword and gets the reply. A panel that opens is not the goal.

Give one step at a time and wait for the person to confirm. Say why each step exists.

## Rules

- The person signs in, accepts invites, publishes the app and handles every secret. Never ask for a secret in chat (see AGENTS.md).
- Meta renames screens often. If one does not match, ask what they see. Do not guess.
- Ask before creating or changing anything in their Meta or Cloudflare account.

## 1. Check before starting

- Instagram **professional** account (business or creator), set to **public**.
- A business portfolio at business.facebook.com that includes that Instagram account.
- A second Instagram account to test with.
- A Cloudflare account with Workers Paid ($5 a month), and a GitHub account.

## 2. Deploy

They click **Deploy to Cloudflare** in README.md and fill in two secrets: `ADMIN_PASSWORD` (12+ characters) and `ENCRYPTION_KEY` (32+ random characters). They save both in a password manager.

Then they open the Worker's address and create their account: `ADMIN_PASSWORD`, an email and a new password. The Setup page shows the rest of the steps with their own addresses to copy.

From a terminal instead: `bun install`, `bun run deploy`, then `bunx wrangler secret put ADMIN_PASSWORD` and `bunx wrangler secret put ENCRYPTION_KEY`.

## 3. Create the Meta app

**With Meta's MCP server** (`https://mcp.facebook.com/devtools`; Claude Code: `claude mcp add --transport http meta_devtools https://mcp.facebook.com/devtools`, then `/mcp` to sign in). When signing in they select the right portfolio and "all current and future apps". You can then do, after a yes:

1. `devtools_business_list`: confirm the portfolio by name.
2. `devtools_app_create`: the name cannot contain Insta, Gram, Face, Book or FB.
3. `devtools_app_business_manage`: link it to the portfolio.
4. `devtools_app_use_cases_manage` with `INSTAGRAM_BUSINESS`.

**Without it**, they follow step 1 of the Setup page.

Either way these stay manual, and the Setup page explains them: privacy address, app secret, configuration, tester invite, token.

- The tester is the **business** account that will reply, not the one used for testing. Skipping this makes DMs silently never arrive.
- Keep the configuration's suggested values.

## 4. Connect

They paste the app secret and the token in Setup. KeyReply checks both, sets the webhook and turns on notifications. If it fails, the page says what to fix.

## 5. Publish and prove it

1. They **publish** the Meta app. App Review is not needed for their own account.
2. Create a first rule with the manage-rules skill.
3. From the second account, comment the keyword on a public post. Look in message requests too, on the phone.
4. Confirm it in Activity, or with `bun run kr doctor`.

Done means the second account received the message. If not, use the troubleshoot skill.
