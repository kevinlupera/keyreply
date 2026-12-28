# KeyReply

Someone comments **GUIDE** on your reel, sends it by DM or replies to your story with it. They get your message with your link in seconds, sent from your own Instagram account.

It runs on your Cloudflare account through Meta's official API. No contact limits, and nobody else holds your messages.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/kevinlupera/keyreply)

[Leer en español](README.es.md)

## What you need

| | Cost |
| --- | --- |
| A public Instagram business or creator account | Free |
| A Meta business portfolio with that account in it | Free |
| Cloudflare Workers Paid | $5 a month |
| A GitHub account, for your copy of the code | Free |

## Set it up

1. **Click the button above.** Choose an admin password and a random encryption key. Save both.
2. **Open your new address** and create your account with that admin password. You also need it if you forget your own.
3. **Follow the Setup page.** It walks you through creating your Meta app, with the addresses ready to copy. You paste two values back and KeyReply does the rest.
4. **Publish the Meta app**, create a rule and write the keyword from another account.

The Meta part is the slow one. Meta requires every reply tool to run on an app, and this one is yours. You do not need App Review for your own account.

**With an AI agent:** open your copy in Claude Code or a similar tool and say "set this up". The instructions are in [AGENTS.md](AGENTS.md) and `.claude/skills/`. Never paste passwords or tokens in the chat.

## What it does

- Answers keywords in comments, DMs and story replies, with text and an optional link button.
- Replies in public under the comment too, only after the DM is sent.
- Listens on every post or just one.
- Waits and tries again when Instagram asks to slow down.
- Shows what was sent and why something failed.

It does not have an inbox, multi-step flows, AI answers or several accounts per install.

## Limits

- Instagram allows one DM per comment, within 7 days, and replies to messages within 24 hours.
- Instagram limits how many messages an account can send. On a viral post, replies wait and go out later. Comment replies that wait more than 3 days are dropped.
- If Instagram does not confirm a message, KeyReply does not send it again: it may have arrived.
- Buttons may not show on a computer.

## Privacy

Your database keeps your rules and 30 days of activity: who got a reply, when and the result. It never stores what people write. Your app secret and token are encrypted.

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
