# References & Acknowledgements · 参考项目与致谢

[English README](../README.md) · [中文 README](../README.zh-CN.md)

These projects and articles informed the design of Everwick. Each link points to the original author's work. [Runtime dependencies](DEPENDENCIES.md) are listed separately.

以下项目与文章帮助我们比较了不同的设计取舍。链接指向作者的原作，[运行依赖](DEPENDENCIES.md)单独列出。

## Context & Prompt Caching · 上下文与缓存

- [NyraSeithhh/cache](https://github.com/NyraSeithhh/cache) — Stable prefixes and the placement of changing context · 稳定前缀与动态内容的位置
- [Cheiineeey/relay-cache-where-it-breaks](https://github.com/Cheiineeey/relay-cache-where-it-breaks) — Diagnosing cache misses on relay routes · 中转渠道的缓存排查。另见[《别让缓存睡着》](https://cheiineeey.github.io/relay-cache-where-it-breaks/别让缓存睡着.html)
- [Cheiineeey/api-where-it-breaks](https://github.com/Cheiineeey/api-where-it-breaks) — Tool calls, streaming and session migration · 工具调用、流式响应与会话迁移
- [tsuru0805/api-to-claude-code-p](https://github.com/tsuru0805/api-to-claude-code-p) — Protocol differences and context thresholds · 协议差异与上下文水位
- [bvsden/chunked-continuity-compaction](https://github.com/bvsden/chunked-continuity-compaction) — Keeping recent turns verbatim and tracking what a summary covers · 保留近期原话与追踪压缩覆盖范围

## Memory & Retrieval · 记忆与检索

- [串串老师 (#CHUAN2) · Hamster Nest](https://github.com/chuan-101/Hamster-Nest) — The early design inspired the use of a shared Supabase store across clients. The link points to the later project featuring Syzygy. This credit is for the original idea. 感谢串串老师早期分享用 Supabase 连接不同聊天端的思路。链接指向后来包含 Syzygy 的项目，致谢针对早期架构理念，未采用后续项目的实现。
- [OpenAI · Dreaming: Better memory for a more helpful ChatGPT](https://openai.com/index/chatgpt-memory-dreaming/) — Revisiting memories outside a live conversation inspired [Dreaming](dreaming.md). Everwick’s two stages, reflections and open threads are independent designs. 在对话之外重新整理记忆的启发，浅梦、深梦与未完探索的具体设计见[专题三](dreaming.zh-CN.md)。

- [lilysttail/Resurface](https://github.com/lilysttail/Resurface) — Evidence retrieval and neighboring turns · 原文证据与相邻轮次
- [Ivyy-Ting/companion-memory](https://github.com/Ivyy-Ting/companion-memory) — Layered memory and event indexes · 记忆分层与事件索引
- [blueberriely/memory-gateway](https://github.com/blueberriely/memory-gateway) — Deciding when to retrieve and how to filter results · 召回时机与候选过滤
- [wave2234/memory-palace-gateway](https://github.com/wave2234/memory-palace-gateway) — Recall across windows, names and candidate ranking · 跨窗口连续性、专名召回与候选分级
- [LucieEveille/kiwi-mem](https://github.com/LucieEveille/kiwi-mem) — Memory layers and background consolidation · 长期记忆分层与后台整理
- [dankefox/eggshell-memory](https://github.com/dankefox/eggshell-memory) — [Evidence windows and event timing · 证据窗口与事件时间](https://github.com/dankefox/eggshell-memory/tree/main/recall)

## Autonomous Activities · 自主活动

- [Cheiineeey/always-here](https://github.com/Cheiineeey/always-here) — [Wake-up example · 唤醒示例](https://github.com/Cheiineeey/always-here/blob/main/wake_up_example.js). A lightweight check can lead to an activity that ends silently. 轻量检查后，模型仍可以选择安静结束。

## Further Reading · 延伸阅读

- [KKarsyline/Callback_DLC](https://github.com/KKarsyline/Callback_DLC) — Associative recall with traceable sources · 有原文依据的联想式召回
- [潮汐 · Tide](https://fishisfish0614.github.io/tide/1/) · [潮汐 II · Tide II](https://fishisfish0614.github.io/tide/2/) — Memory organization and the context available when a session resumes · 常驻会话中的记忆整理与恢复
