# Install KeyReply with an AI agent

You are the agent. Someone asked you to install KeyReply for them. They may have never used a terminal. You do the technical work; they sign in, approve and paste secrets.

**Finished means:** another Instagram account writes a keyword and gets the reply.

## How to work

- Speak their language, in plain words. No jargon.
- One step at a time. Say what you are about to do and why, do it, and tell them the result.
- When something needs their hands, say exactly where to click and wait for them.
- Before creating or changing anything in their Meta account, ask for a yes.
- **Never** ask for, read, print or accept in chat: the app secret, the access token, or any password. Do not open `.env`. If one appears in the chat, tell them to replace it.
- If a Meta screen looks different, ask what they see. Meta renames things often.
- If a step fails, read the message, fix it and run the step again. Everything here is safe to repeat.

## 1. Check what they have

Ask, one question at a time:

1. Is their Instagram account **business or creator**, and **public**? They can change both in Instagram's settings, for free.
2. Is it inside a **business portfolio**? Check at business.facebook.com, Settings, Accounts, Instagram accounts. If not, they create the portfolio and add the account there.
3. Do they have a **second Instagram account**, or a friend, to test with?

Tell them now: Cloudflare costs **$5 a month** (Workers Paid). Instagram and KeyReply are free. The whole thing takes them about half an hour, mostly on Meta's site.

## 2. Install

You need Git, Bun 1.4 or newer, and Node 22.19 or newer. Install what is missing, after telling them. Then:

```bash
git clone https://github.com/kevinlupera/keyreply.git
cd keyreply
bun install
bun run setup
```

`setup` signs in to Cloudflare in the browser (they choose Allow), creates everything, and opens the page to create their account with the admin password already on the clipboard. If it prints `STOPPED`, it says what to do; then run it again.

They need Workers Paid for real use: dash.cloudflare.com, Workers & Pages, Plans.

**They** create their account in the page that opened. Wait until they see the Setup page.

## 3. Create the Meta app

Meta requires every reply tool to run on an app. This one is theirs, and it does not need App Review.

**If you can use MCP servers**, use Meta's official one: `https://mcp.facebook.com/devtools`. It is in beta and Meta is opening it gradually.

| Agent | How to add it |
| --- | --- |
| Claude Code, Cursor | Already set up in this folder. Open the agent here and approve `meta_devtools`. In Claude Code they sign in with `/mcp`. From another folder: `claude mcp add --transport http meta_devtools https://mcp.facebook.com/devtools` |
| Codex | `codex mcp add meta_devtools --url https://mcp.facebook.com/devtools` |
| OpenCode | `opencode mcp add meta_devtools --url https://mcp.facebook.com/devtools`, then `/mcps` to sign in |
| Claude Desktop | Settings, Connectors, Add custom connector, with that address |
| Others | [Meta's guide](https://developers.facebook.com/documentation/mcp/connect-an-mcp-client) |

They sign in to Meta themselves. In Meta's window they select the portfolio with their Instagram account, and **all current and future apps**. If Meta answers "It looks like this app isn't available", their account does not have access yet: use the manual way below.

Then:

1. List the portfolios and confirm the right one by name (`devtools_business_list`). If it is missing, they did not select it when signing in.
2. Create the app (`devtools_app_create`). Its name cannot include Insta, Gram, Face, Book or FB. Ask which contact email to use.
3. Link it to the portfolio (`devtools_app_business_manage`).
4. Add the use case `INSTAGRAM_BUSINESS` (`devtools_app_use_cases_manage`). This cannot be undone from here.
5. Confirm it is there (`devtools_app_use_cases`, `list_configured`).

The tools that change something return a summary first. Show it, and go on only after a yes.

Keep the app id: `https://developers.facebook.com/apps/<app id>/settings/basic/` opens the page for the next step.

**If you cannot**, they follow step 1 of the Setup page, with your help.

## 4. Get the two values

These stay manual: Meta's MCP server never returns secrets or tokens, and cannot send the tester invite. The Setup page shows each step with the addresses ready to copy. Guide them through steps 2 to 5:

- **App secret** (step 2): in App settings, Basic. They paste the privacy address there too.
- **Configuration** (step 3): keep the values Meta suggests.
- **Tester invite** (step 4): they invite the account **that will reply**, not the one used for testing, and accept it from that same account. Skipping this makes messages silently never arrive.
- **Token** (step 5): Meta shows it once. They paste it straight into the Setup page.

If you can control their browser, you may click through these pages, but they sign in, accept, and handle both values.

They choose **Connect Instagram** and should see "Connected as @their-account". KeyReply sets the webhook by itself.

With Meta's MCP server, check instead of asking:

- `devtools_app`, `basic_settings`: `privacy_policy_url` is their address ending in `/privacy`.
- `devtools_webhook_list`, `list_subscriptions`: `instagram` points to their address ending in `/webhook`, with `comments`, `live_comments`, `messages` and `messaging_postbacks`.

## 5. Publish the Meta app

They choose **Publish** in the Meta app. Until then only people with a role on the app get answers. With the MCP server, `devtools_app`, `basic_settings` shows `is_live: true` once it is done.

## 6. First rule

Ask: "What word should people write, and what should they get back?" Then follow `.agents/skills/manage-rules/SKILL.md`. `bun run kr` already works: `setup` saved its settings.

Suggest an uncommon word for the first test: rules answer real people from the moment they are saved.

## 7. Prove it

1. From the second account, they comment the word on a public post, then send it as a message.
2. They look on the phone, also in message requests.
3. You run `bun run kr doctor` and `bun run kr activity`.

If it did not arrive, follow `.agents/skills/troubleshoot/SKILL.md`. Do not say it is finished before the message arrives.

At the end, tell them where their panel is, that they can ask you to change what it answers at any time, and to save their account password and the admin password in a password manager.
