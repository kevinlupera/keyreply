# KeyReply

Self-hosted Instagram keyword replies. One Cloudflare Worker, one D1 database, one queue, one Instagram account per install. Someone comments, messages or replies to a story with a keyword, and gets a DM through Meta's official API.

People who install this may never have used a terminal. Explain each step in plain words and hand over one thing at a time.

## Pick a skill

| The person wants to | Skill |
| --- | --- |
| Install it or connect Instagram | `INSTALL.md` |
| Create or change what it answers | `.agents/skills/manage-rules/SKILL.md` |
| Find out why something was not answered | `.agents/skills/troubleshoot/SKILL.md` |

Skills live in `.agents/skills`, where most agents look for them. `.claude/skills` only links there: edit the originals.

`.mcp.json` (Claude Code) and `.cursor/mcp.json` (Cursor) add Meta's official MCP server, `https://mcp.facebook.com/devtools`. It creates and checks the Meta app. For another agent, see step 3 of `INSTALL.md`. Every change to someone's Meta account needs their yes first.

## Secrets

- Never ask for, print, read aloud or accept in chat: the app secret, the access token, `ADMIN_PASSWORD`, `ENCRYPTION_KEY`. The person types them into Cloudflare, the panel or `.env` themselves. Do not open `.env` or `.dev.vars`.
- If one lands in the chat, tell them to replace it.
- Do not create `.env.example`: the Deploy to Cloudflare button would ask for its values as secrets.

## Commands

```bash
bun install
bun test
bun run typecheck
bun run setup          # install on Cloudflare; safe to repeat, never prints secrets
bun run dev            # local, reads .dev.vars
bun run deploy         # deploys, then applies database migrations
bun run kr help        # manage a running install; needs KEYREPLY_URL and KEYREPLY_PASSWORD in .env
```

Use Bun. Pin exact versions, never `^` or `~`. The project deploys with Wrangler, not `cf`: only Wrangler projects get the secrets prompt and the migration step from the deploy button.

## Code map

| File | What it does |
| --- | --- |
| `src/index.tsx` | Routes, JSON API, queue and cron entry points |
| `src/auth.ts` | Better Auth: one owner account, sessions in D1. `ADMIN_PASSWORD` creates and recovers it |
| `src/process.ts` | Event to queued send, delivery, pauses, cleanup |
| `public/flow-model.js` | What a flow is and when it can be delivered. Shared by the Worker and the editor |
| `public/flow.js`, `public/flow.css` | The flow editor. The only part of the panel that needs JavaScript |
| `src/meta.ts` | Everything that talks to Meta: connect, parse webhooks, send, read errors |
| `src/links.ts` | Counted links: signed, so they outlive the 30 days and cannot point elsewhere. Off by default |
| `src/rules.ts` | Validation, matching and storage of rules |
| `src/contacts.ts` | People who wrote a keyword, their tags, and the CSV |
| `src/i18n.ts` | Spanish for every text in the panel; the English text is the key |
| `src/views.tsx`, `public/` | Panel and public pages. Works without JavaScript |
| `test/fixtures/webhooks.json` | Real webhooks from Instagram, with personal data removed |

## Design

Phone first: base styles are for 360 px, `min-width` adds the rest. Touch targets are at least 44 px. Yellow is only for what the account says.

Every text people see goes through `t("...")` and has its Spanish in `src/i18n.ts`, or it does not compile. Save reasons in the database in English; they are translated when shown. The JSON API stays in English.

## Rules that must not break

- **Never send twice.** A send is taken (`queued` or `waiting` to `sending`) before calling Meta. Meta codes 1 and 2, 5xx and no answer mean "may have arrived": mark `unknown`, never retry.
- **Only rate limits are retried**, and one pause applies to the whole queue. Put the job back with `send`, not `retry`: Queues discards a message after 100 retries.
- **Save, then answer 200.** If saving or queueing fails, the webhook answers 500 so Meta delivers again.
- **Never answer ourselves**: skip echoes and the account's own comments.
- **Each message of a flow is its own row** in `sends`. Its event id is `flow:<previous row>:<exit>`, so a second tap or an interrupted run cannot send it again.
- **A "follows you?" condition is answered when its row is delivered**, not when it is saved. The row moves on to the message the answer leads to. No answer from Instagram means "no".
- **Texts shown by the editor** are listed in `EDITOR_TEXTS` in `src/views.tsx`.
- **The public reply goes out only after a confirmed DM.**
- **Do not store or log what people write.**
- Verify `X-Hub-Signature-256` over the raw body before parsing it.
- Sign-up stays closed. Only `/owner/claim`, which checks `ADMIN_PASSWORD`, creates the account.
- Every change to `migrations/` is a new file. New code runs for a few seconds before its migration: it may fail then, but must not lose events.
- After updating Better Auth, compare its schema with `migrations/0002_auth.sql` and add a migration if it changed.
