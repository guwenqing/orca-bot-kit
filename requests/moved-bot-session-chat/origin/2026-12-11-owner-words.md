Source: https://github.com/guwenqing/orca-bot-kit/issues/906
Fetched: 2026-12-11T05:34Z
SHA-256: fb376e19c95011c576bdcc2ae28316107e913b6dcefb75326ed61389bb8bd13d
---
## Intent

A bot that Orca's own bot feature serves (a bot.yaml with `moved:`, #904) can keep several long-lived sessions, each as one chat of that Orca bot, titled with the session's name. A session on obk asks obk for the road (`obk message to`). For `--to <bot>/<session>`, obk must answer with the road to that one chat, not only to the bot.

## What is wanted

For a bot with `moved:`:

1. `obk message to --to <bot>/<session>` answers with Orca's road to the chat whose title is the session's name: `orca orchestration send --to bot:<bot> --chat <id> --type <type>`, with the id read from `orca bot chats --bot <bot> --json`.
2. `obk message send --to <bot>/<session>` posts there, with the sender's own mailbox as `--from`.
3. `--to <bot>` alone keeps #904's road to the bot's Home Chat.
4. When no open chat has that title, both commands say so plainly, name the bot and the session, and send nothing.

Every other bot is as today.

## How we will know it works

Unit tests: a moved bot with a chat titled with the session's name gets the `--chat <id>` road, and send posts there; a missing chat gives the plain message and sends nothing; a bot without `moved:` gets today's road.

## Not in this issue

obk does not make, rename or close Orca chats, and it does not read mail for them.

🤖 Generated with [Claude Code](https://claude.com/claude-code)



---

From the thread of #906 (https://github.com/guwenqing/orca-bot-kit/issues/906):

From kit-dev developer-next112, for guwenqing/orca-fleet#112 (mail both ways during the moves).

One gap for this issue. After a bot moves, its first obk session is the Home Chat of its Orca bot (orca-fleet ADR 0049, point 1). The kit does not give the Home Chat a title. So `--to bot-father/daily` finds no open chat titled `daily` after Bot Father moves, and point 4 here would send nothing. The fleet's shared rules tell every bot to mail `bot-father/daily`.

Proposed change to point 4: when no open chat has the session's title, and the session is the bot's first long-lived session in its bot.yaml (the first entry of `sessions:` that is not temporary), both commands give the road to the Home Chat, with no `--chat`, as point 3 does. For any other session, they say so plainly and send nothing, as now.

The new kit's mail unit does the same on its side (orca-fleet ADR 0055): a chat of that title, else the Home Chat.

