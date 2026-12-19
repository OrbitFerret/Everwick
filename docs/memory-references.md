# References & Acknowledgements · 参考项目与致谢

[中文总导读](memory-overview.zh-CN.md) · [Memory overview](memory-overview.md) · [Everwick References](references.md)

Everwick Memory 从早期官端的日记、长期记忆与换窗实践发展而来。我们在设计过程中阅读了来自社区的多项公开项目和讨论，包括共享记忆架构、混合检索、跨会话连续性，以及历史记忆整理。感谢各位作者分享的实践与探索。下面按主题列出原作和启发我们的地方。代码来源及运行依赖另行说明。

The Memory topic grew out of earlier practices with journals, long-term memory and conversation transitions. The following projects and articles informed our exploration of shared memory, retrieval, continuity and memory consolidation. Thank you to the authors who shared their work. Code attribution and runtime dependencies are documented separately.

## Shared Memory & Continuity · 共享记忆与连续性

- [chuan-101/Hamster-Nest](https://github.com/chuan-101/Hamster-Nest) — An early design shared by 串串老师 (#CHUAN2) inspired us to use Supabase as a shared store across clients. We developed the journal, review, startup, retrieval and Dreaming workflows around our own needs · 串串老师（#CHUAN2）早期分享的架构使我们注意到可以用 Supabase 作为跨端共同记忆底座。这是最初的设计启发。后续 Notion 日记、人工审核、启动装配、检索与梦境机制按自己的使用需求逐步形成。
- [Ivyy-Ting/companion-memory](https://github.com/Ivyy-Ting/companion-memory) — Layered memory, event indexes and tracing a summary back to its source · 分层记忆、事件索引与从摘要定位原文的设计参考。

## Memory Retrieval · 记忆检索与证据

- [lilysttail/Resurface](https://github.com/lilysttail/Resurface) — Hybrid retrieval, source evidence and neighboring turns · 原始证据、混合检索及相邻对话轮次的设计参考。
- [blueberriely/memory-gateway](https://github.com/blueberriely/memory-gateway) — When to retrieve, how to combine two search paths, filter candidates and compare results in shadow mode · 判断何时值得召回、双路检索、候选过滤与旁路对照的研究参考。
- [wave2234/memory-palace-gateway](https://github.com/wave2234/memory-palace-gateway) — Continuity across windows, proper names, ranking and diagnostics · 跨窗口连续性、专名召回、候选分级与诊断机制的参考。
- [dankefox/eggshell-memory](https://github.com/dankefox/eggshell-memory) — [Evidence windows and event timing](https://github.com/dankefox/eggshell-memory/tree/main/recall) helped us think about how to return from a snippet to the surrounding evidence · 证据窗口与事件时间边界的设计参考。帮助我们思考召回后如何回到有依据的原文，而不只留下孤立片段。

## Dreaming & Memory Consolidation · 梦境与记忆整理

- [LucieEveille/kiwi-mem](https://github.com/LucieEveille/kiwi-mem) — Self-hosted memory gateways, memory layers and background consolidation · 自托管记忆网关、长期记忆分层与后台整理的设计参考。
- [OpenAI — Dreaming: Better memory for a more helpful ChatGPT（2026-06-04）](https://openai.com/index/chatgpt-memory-dreaming/) — The idea of synthesizing memories in the background inspired us. We designed light and deep dreams, reading progress, evolving reflections and open threads independently. We make no claims about OpenAI’s internal architecture. · 后台记忆整合的公开设计理念。Everwick 的浅梦、深梦、阅读进度、反思演变和未完篇章是结合自身需求设计的机制，不推断或声称复现 OpenAI 内部架构。

## Further Reading · 延伸阅读与相关专题

以下资料与记忆或连续性有关，有些属于 Everwick 第一专题，有些还在探索中。

These references also cover context management and autonomous activity in Everwick’s first topic, along with ideas we’re still exploring.

- [KKarsyline/Callback\_DLC](https://github.com/KKarsyline/Callback_DLC) — Associative recall with traceable sources, an idea for future exploration · 联想线索及有原文依据的记忆重现，留待后续探索。
- [bvsden/chunked-continuity-compaction](https://github.com/bvsden/chunked-continuity-compaction) — Context compaction and tracking which turns a summary covers while retaining recent messages verbatim · 分段压缩、近期原文及覆盖范围，与 Everwick 第一专题的上下文管理相关。
- [潮汐 · Tide](https://fishisfish0614.github.io/tide/1/) · [潮汐 II · Tide II](https://fishisfish0614.github.io/tide/2/) — Memory organization and session resumption · 常驻会话中的记忆整理与恢复。
- [Cheiineeey/always-here](https://github.com/Cheiineeey/always-here) — [Wake-up example](https://github.com/Cheiineeey/always-here/blob/main/wake_up_example.js) for autonomous activity, including the option to stay silent · 自主活动与允许静默结束的研究参考，属于 Everwick 第一专题的相关设计。

---

缓存、上下文、API 接入与自主活动等参考项目见[整仓库参考文献](references.md)。运行依赖和许可见[依赖清单](DEPENDENCIES.md)。直接复用、修改或派生的第三方代码需按其实际来源及许可另行声明。

See [Everwick References](references.md) for caching, context management, API integration and autonomous activity. See [Dependencies](DEPENDENCIES.md) for runtime dependencies and licenses. Reused, modified or derived third-party code requires separate attribution under the applicable licenses.
