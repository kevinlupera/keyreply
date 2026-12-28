# KeyReply

Someone comments **GUIDE** on your reel, sends it by DM or replies to your story with it. They get your message with your link in seconds, sent from your own Instagram account.

It runs on your Cloudflare account through Meta's official API. No contact limits, and nobody else holds your messages.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/kevinlupera/keyreply)

[See it in action](https://kevinlupera.github.io/keyreply/) | [Leer en español](README.es.md)

![Building a flow in the panel: a keyword, a question with two buttons and a different answer for each. Then the same flow 30 days later, with how many people tapped each button and opened the link](docs/demo-en.gif)

## What you need

| | Cost |
| --- | --- |
| A public Instagram business or creator account | Free |
| A Meta business portfolio with that account in it | Free |
| Cloudflare Workers Paid | $5 a month |
| A GitHub account, for your copy of the code | Free |

## Set it up

### Ask your AI to do it

Open Claude Code, or another AI agent that can use your computer, and paste this:

```text
Install KeyReply for me. Read https://raw.githubusercontent.com/kevinlupera/keyreply/main/INSTALL.md and follow it step by step.
```

It does the technical work, creates your Meta app through [Meta's official MCP server](https://developers.facebook.com/documentation/mcp/devtools-mcp) if your agent supports it, and tells you when to click. You sign in, approve and paste two values. Never paste passwords or tokens in the chat.

### Or do it yourself, without a terminal

1. **Click the button at the top.** Choose an admin password and a random encryption key. Save both.
2. **Open your new address** and create your account with that admin password. You also need it if you forget your own.
3. **Follow the Setup page.** It walks you through creating your Meta app, with the addresses ready to copy. You paste two values back and KeyReply does the rest.
4. **Publish the Meta app**, create a rule and write the keyword from another account.

Either way, the Meta part is the slow one. Meta requires every reply tool to run on an app, and this one is yours. You do not need App Review for your own account.

## Change what it answers

The folder works with any AI agent that reads `AGENTS.md` and `.agents/skills`, such as Claude Code, Codex, Cursor or OpenCode.

Use the panel, or ask your AI from the KeyReply folder: "when someone comments GUIDE, send them this link".

## What it does

- Answers keywords in comments, DMs and story replies, with text and an optional link button.
- Builds flows on a visual canvas: ask with buttons, send a different answer for each one, and follow up hours later.
- Takes one path for followers and another for everyone else. Instagram only says who follows you after they write or tap a button.
- Replies in public under the comment too, only after the DM is sent.
- Listens on every post or just one.
- Waits and tries again when Instagram asks to slow down.
- Shows replies by day, rule and place, and why something failed.
- Shows how many people each rule reached and, in a flow, how many tapped each button.
- Counts who opens your links, if you turn it on in Setup. Those links pass through your KeyReply address first.
- Keeps a list of the people who wrote a keyword, lets you tag them and exports it as CSV.
- Works in English and Spanish. It follows the browser, and you can change it in Setup.

<img src="docs/activity-en.webp" width="300" alt="The Activity page on a phone: replies sent per day over 30 days, and replies by rule">

The animation and the screenshot show sample data.

It does not have an inbox, AI answers or several accounts per install.

## How it works

```mermaid
flowchart TD
    A["Someone comments GUIDE"] --> B{"Does a rule match?"}
    B -- "No" --> C["Nothing is sent or stored"]
    B -- "Yes" --> D["The reply is saved and waits its turn"]
    D --> E["KeyReply sends the private message"]
    E --> F{"What does Instagram say?"}
    F -- "Delivered" --> G["The public reply goes out, if you wrote one"]
    F -- "Slow down" --> D
    F -- "No clear answer" --> H["It is not sent again: it may have arrived"]
```

Everything in the diagram runs on your own Cloudflare account: one Worker, one database and one queue.

## Limits

- Instagram allows one DM per comment, within 7 days, and replies to messages within 24 hours.
- Instagram limits how many messages an account can send. On a viral post, replies wait and go out later. Comment replies that wait more than 3 days are dropped.
- If Instagram does not confirm a message, KeyReply does not send it again: it may have arrived.
- Buttons may not show on a computer.

## Privacy

Your database keeps:

- Your rules.
- 30 days of activity: who got a reply, when, the result and, if you count links, when they first opened one.
- Contacts: the Instagram ID and username of each person who wrote a keyword, the first and last time, and the tags you add. A contact is removed 12 months after the last time they wrote a keyword or tapped a button, or when you delete it. Deleting a contact also removes their name from the activity.

It never stores what people write. Your app secret and token are encrypted.

A CSV you download is a copy on your computer: KeyReply cannot delete it. If someone asks you to delete their data, remove them from your copies too.

## Develop

Needs Bun 1.4 and Node 22.19 or newer (for Wrangler).

```bash
bun install
cp .dev.vars.example .dev.vars   # fill in both values
bun run dev
bun test && bun run typecheck
```

## Credits

MIT licensed. Its handling of Meta's undocumented behavior builds on what [FewChat](https://github.com/jasonc00person/fewchat) and [OpenReply](https://github.com/diwennee/openreply) published. Not affiliated with Meta, Instagram, Cloudflare or ManyChat.
