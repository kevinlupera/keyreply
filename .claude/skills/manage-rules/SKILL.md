---
name: manage-rules
description: Create, change, pause or delete KeyReply keyword rules. Use when someone describes a reply in their own words, such as "when people comment GUIDE send them this link", "cuando comenten PRECIO responde...", "stop answering that word" or "only on my last reel". Needs an install that is already connected.
---

# Manage rules

Run `bun run kr rules list` first: change an existing rule instead of adding a second one for the same keyword.

If it says `.env` is missing values, ask the person to create `.env` themselves with `KEYREPLY_URL=https://their-worker-address` and `KEYREPLY_PASSWORD=` the `ADMIN_PASSWORD` from Cloudflare, not their account password. Do not open that file. They can also do everything in the panel.

## From a request to a rule

| Field | Meaning |
| --- | --- |
| `triggers` | Any of `comment`, `message` (DM), `story` (reply to a story) |
| `keywords` | List. Whole words; capitals and accents do not matter. `"*"` answers everything |
| `message` | What they get. Up to 640 characters |
| `buttonTitle`, `buttonUrl` | Optional, both or neither. Title up to 20 characters, link with https |
| `publicReply` | Optional, comments only. Posted after the DM is sent |
| `mediaId` | Optional, comments only. One post; ids from `bun run kr media` |
| `enabled` | `false` pauses the rule |

- Use the person's own words for the message. Do not invent links, prices or promises.
- `guide` does not match `guides`: add plurals and common misspellings as extra keywords.
- `*` on `message` answers every DM, including friends and customers mid-conversation. Warn before using it.
- When it is unclear where the keyword will be used, ask. One question.

Show the rule in plain words and get a yes before saving: it starts answering real people right away.

```bash
bun run kr rules add '{"triggers":["comment","story"],"keywords":["guide","guides"],"message":"Here is your guide.","buttonTitle":"Open guide","buttonUrl":"https://example.com/guide","publicReply":"Sent! Check your messages."}'
bun run kr rules update 3 '{"enabled":false}'
bun run kr rules delete 3
```

In a message with an apostrophe, write it as `\u0027` inside the JSON.

## Which rule answers

A rule for one post beats a rule for any post, a keyword beats `*`, then the oldest rule wins. Only one rule answers each message.

The same person gets a comment reply once a day per rule. To test again, use **Reset history** on the rule's page.

Finish by asking them to test from another account, then check `bun run kr activity`.
