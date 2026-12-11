# moved-bot-session-chat
Tier: 1 · Status: concluded

## Owner's words and dialog

- 2026-12-11 the owner's words, snapshot origin/2026-12-11-owner-words.md

## Organized requirement

<!-- R1 from:2026-12-11-owner-words.md -->

### R1 A session of a bot that Orca's own bot serves gets the road to its own chat

In obk, for a bot whose bot.yaml has `moved:`, `obk message to --to <bot>/<session>` MUST answer with Orca's road to the open chat of that Orca bot whose title is the session's name: `orca orchestration send --to bot:<bot> --chat <id>`, with the id read from `orca bot chats --bot <bot> --json`, and `obk message send` MUST post there, with the sender's own mailbox as `--from`. When no open chat has that title and the session is the bot's first long-lived session (the first entry of `sessions:` in its bot.yaml that is not temporary), the road MUST be the bot's Home Chat: `--to bot:<bot>` with no `--chat`. Otherwise, when no open chat or more than one has that title, or Orca cannot list the chats, both commands MUST say so, name the bot and the session, and send nothing. `--to <bot>` alone keeps the road to the Home Chat. obk does not make, rename or close Orca chats.
Signed off: 2026-12-11 owner, origin/2026-12-11-signoff.md

## Outcome

Concluded 2026-12-11 with al conclude, on the working tree at 26d8fb2.

- R1 A session of a bot that Orca's own bot serves gets the road to its own chat, version 1, signed in S1:
  - KIT-57 rule: in docs/prd/prd.md, serves it
- Not known: whether the code, tests and documents do what the paragraphs say; whether the work has ended: the tool does not take a merged task or a reconciled spec as evidence of that.
