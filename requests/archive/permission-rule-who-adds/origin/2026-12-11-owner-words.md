Source: https://github.com/guwenqing/orca-bot-kit/issues/907
Fetched: 2026-12-11T05:37Z
SHA-256: 7053b275245cf4e43c759dd3a7b00a2cd88b55f0f44ce653854d364676308c8c
---
## The problem

rules/limits.md says: "Permission rules and approvals are the kit's to write: its default set at once, anything else after the user's yes to it … Never edit one in or out yourself, Bot Father included." No source holds owner words for the "after the user's yes … Bot Father included" part (rules attribution audit, 2026-12-10). The owner's words go another way:

- 2026-09-26, to Bot Father: "I am fine if you can change the permission list. Please."
- 2026-10-10, the owner's pick: "Keep your judgement (Recommended)".
- 2026-12-10, to kit-dev's architect: "工具包自己的可以加，别的需要我", then "或者让bot father在不确定的情况问我".

The fleet's rules now say: the kit's own commands, Bot Father adds the rule; any other rule, Bot Father decides and asks the owner when it is not sure. The kit's unit says the opposite, and every bot reads both.

## What done means

- limits.md no longer forbids the fleet's manager to add a permission rule by the kit's command. It still forbids a hand edit of a settings file, and a bot granting rules to itself.
- The unit cites no owner words that no source holds.
- The test that pins the rule text is changed by a separate author first.

## Not in this issue

The new kit's same unit (guwenqing/orca-fleet#116 covers it).

Goes in the last obk release before the moves.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
