Source: https://github.com/guwenqing/orca-bot-kit/issues/900#issuecomment-7504195641
Fetched: 2026-12-08T03:00Z
SHA-256: 0940ffbd5f08db53a4f4582f6770811957dcae58dfd60a42ca339d8ee04fee04
---
The owner's words on 2026-12-07 evening (EST), in the owner's chat with kit-dev/architect. They correct the architect's reading of the move. Quoted as written.

- 2026-12-07 21:55 EST (2026-12-08T02:55Z): "你理解错了，理解的非常错误，没有说所有的fleet的东西都要全部都一次一次的搬过去。我的意思是说，你先把需要弥补的部分做好。我们整个kit就直接变成dependent on新的东西，你可以新建一个raple成总新重新整个来。如果你觉得更方便的话，然后测试通过了，没问题了，我们一个个搬。"
  ("You understood it wrong, very wrong. I did not say that everything in the fleet must all move over at once. I mean: first build the parts that must be filled in. The whole kit then depends directly on the new thing. You can make a new repo and do the whole thing again from the start, if you think that is easier. Then, when the tests pass and nothing is wrong, we move them one at a time.")
- 2026-12-07, about 21:57 EST: "我觉得还是考虑考虑是不是新建一个reportory，然后在那边把需要的部分给建好，你觉得呢？然后再一个个搬，然后再把旧的东西给下架。"
  ("I think we should consider making a new repository and building the needed parts there. What do you think? Then move them one at a time, and then take the old things down.")
- 2026-12-07, about 21:58 EST: "我比较希望于把那个缺的部分做成像是一个pug in的东西。" ("I would rather make the missing parts into something like a plugin.") And the owner's correction that followed: "我的意思就是说，如果说有不同的部分需要做成多个，我们就做成多个。" ("What I mean is: if different parts need to be made into several, we make several.")

The architect's answer: yes to a new repo. Reason: while the bots move one at a time, the bots that moved and the bots that did not run side by side on one machine and need different kits at the same time.

These words replace "in one move, with no pilot" in R1 and in ADR 0064, and the sentence "obk stays installed after the move as the way back".

