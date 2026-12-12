Source: https://github.com/guwenqing/orca-bot-kit/issues/915
Fetched: 2026-12-12T04:06Z
SHA-256: 388d030c2a2c1142572510f53ac085f50bbe6168ec48a04522dc2fb02bb884d1
---
## Intent
On Bot Father's move day (2026-12-11), after `moved:` was written, obk's road to the moved bot stopped working. Letters from obk bots to a moved bot must reach it.

## What was seen
- `obk message to --to bot-father/daily` gives: "the kit could not list the chats of Orca's bot bot-father ... Orca refused bot chats --bot bot-father: No bot named bot-father. Nothing is sent."
- A send to `bot:bot-father` is refused: "There is no bot named bot-father on this computer (its bots: bot:test, \"bot:Bot Father\")".
- The owner created the Orca bot with the name "Bot Father", as the move steps say. Its Orca folder is `~/.orca/bots/bot-father`, and its `bot.json` holds its id.
- src/message.js line 102 builds the address as `bot:${to.bot}`, from the fleet's name.

## Boundary
- obk must address a moved bot so that Orca resolves it, whatever display name the owner gave it. Also `bot chats --bot`, which the road uses to find the session's chat.
- Do not ask the owner to rename the bot.
- A patch release of obk follows the merge.

## Done when
A test shows that a moved bot whose Orca display name differs from its fleet name gets obk's letters, and a live send from an obk session reaches Bot Father's main chat.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01XTddWv2ncQt4d8r22C2niy
