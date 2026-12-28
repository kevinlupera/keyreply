---
name: setup-keyreply
description: Install KeyReply and connect an Instagram account, from nothing to the first automatic reply. Use when someone says "set this up", "install it", "deploy this", "connect my Instagram", "instala esto", "configúralo" or needs help with the Meta app. Not for writing rules (manage-rules) or for an install that used to work (troubleshoot).
---

# Set up KeyReply

Follow [INSTALL.md](../../../INSTALL.md) from the first step that is not done yet.

To find it: `bun run kr doctor`. If it says `.env` is missing, start at step 2. If it says Instagram is not connected, start at step 3. If nothing has arrived from Instagram, start at step 5.

Installed with the Deploy to Cloudflare button instead of a terminal: skip step 2. To use `bun run kr`, the person creates `.env` with `KEYREPLY_URL=` their address and `KEYREPLY_PASSWORD=` the `ADMIN_PASSWORD` they chose.
