# Dreaming 的一次运行

[English](dreaming.md) · [记忆体系](memory-system.zh-CN.md) · [离线用例](../tests/memory-dream.test.mjs)

塔梨今天装好了舵柄。浅梦可以比对近期安排是否改变，深梦也可以翻到多年前小汀学缝帆的日记。前者不需要重写日记，后者不必解释今天。下面的时间和人物均为虚构。

```mermaid
flowchart TD
    G[Live read and export grants] --> L[Light delta]
    G --> D[Deep catalog]
    L --> A{Eligible material?}
    D --> A
    A -->|no| S[Skip before model]
    A -->|yes| B[Reserve final capacity]
    B --> C[Ask for next action]
    C -->|browse / read| V[Check version and input size]
    V --> B
    C -->|finish| E[Verify source coverage]
    E --> P[Reading checkpoint]
    E --> J[Journal or withheld draft]
    E --> N[Reflection / Open Thread]
    E --> Q[Candidate for human review]
```

## 先有范围，再有阅读

[入口](../memory/dreaming/index.mjs)接受可信宿主提供的 profile、唯一 run、stage（light 或 deep）、授权 revision、截止时间 upper（毫秒）、scopes、可选 restore 和同步存活检查 alive。`grants()` 返回 `{revision,entries}`。每项指定 profile、stage、scope、collection、kind、privacy、excluded、active、read 和 export。普通与私密分开，私密必须明确匹配。浅梦还要求 since。单场授权不自动延长。修改任何权限时原子提升 revision，撤回后中止未完成的外发。已发送的数据无法撤回。

[素材适配器](../memory/dreaming/inventory.mjs)用 `list(grant)` 提供元数据，`resolve(grant,id,version,body)` 在 body 为真时才取正文。返回 id、profile、collection、kind、privacy、active、version、changed、day，可带 summary 和 text。版本必须随正文、标签或范围变化。diary 需 `diary=true`，memory 需 reviewed 且 needsReview=false，candidate 只能处于待审。original 是授权聊天。identity、root、relationship、milestones 单独授权给深梦作背景。journal、reflection、open_thread 只作主观资料。目录列表及每次回读都要在宿主执行实际 ACL。日记目录可从摘要发现线索，正文按版本从 Notion 读取。

- 浅梦取 `since < changed <= upper`，还要求 `historical=false`。宿主设置首次授权起点，不能用补录时间冒充事件增量。已读完整同版本跳过，未完成从首个缺口继续，显式 deferred 可保留。最多从三条非线索素材开始。只有待审线索或没有素材就跳过。
- 深梦允许没有增量。按事件月份挑选较少展示和阅读的起点，轮换最多六个，另有按时间或关键词翻页的完整入口。更新日与经历日分开。browse 一页三条，关键词匹配已展示片段、日期和类别。read 每窗 600 码点。read_diary 可在一次动作内读完最多 3200 码点。相同查询或窗口复用，调用仍记账。
- 目录展示、阅读区间和模型标记独立。只记录本次实际纳入上下文的区间，重叠合并。引用必须来自本场已读窗口，预览和上次进度都不能证明事实。版本变化重置该项。进度以档案和阶段隔离，跨场用前一次 run 与密钥解封 `reopenProgress` 后传入 restore。

## 上限与代价

| 示例策略 | 请求 | 单次输入 | 探索输出 | 收尾 | 总输出 | 工具 | 估计上限 |
|---|---:|---:|---:|---:|---:|---:|---:|
| GPT-5.5 Low 浅梦 | 2 | 8000 | 1200 | 1200 | 2400 | 2 | $0.152 |
| GPT-5.5 High 深梦 | 8 | 24000 | 4000 | 8000 | 32000 | 24 | $1.92 |

这是[单场预算算法](../memory/dreaming/dream-reader.mjs)的示例计价，不代表当前供应商报价。每百万输入、缓存输入、输出分别按 5、0.5、30 美元。预留时按全部未命中算，回执再分开计价。推理包含在输出中。每轮先保留收尾请求和输出，工具批量最多四个，下一轮放不下的结果退回。六轮用满 4000 后只剩 8000 收尾，所以不保证用完八次。深梦可提前请求专门收尾。估算或回执超界、联网结果不明确时终止，宿主须先预扣、查账，不能盲重试。

## 手记、事实和未完问题

程序核对句段覆盖、来源、版本与已读窗口。语义支持程度仍由模型标注、由人复核。事实需要有效证据。主观感想可没有出处，有启发来源的反思也不升级为事实。被拦截的草稿保留 needs_verification。合格提案只进入 pending_review，仍需独立送审。手记不依赖提案。Reflection 可 extend、revise、rebut，Open Thread 可 continue、resolve，均须指向已读同类型旧条目。无产出时也能提交阅读覆盖。无效候选或错误的进度标记不应抹掉可核对的阅读区间。

```js
import {dream} from './memory/dreaming/index.mjs';

export async function runOne(host, stage) {
  const input = await host.authorizedSnapshot(stage);
  const result = await dream(input, host.respond);
  if (!result) return 'skipped';
  const {run} = input;
  const key = await host.keyForRun(run);
  const envelopes = {
    progress: result.sealProgress({run,key}),
    draft: result.seal({run,key}),
    journal: result.sealJournal({run,key})
  };
  await host.commitOnce(run, input.revision, envelopes, result.receipts);
  return 'committed';
}
```

这里只示意宿主接口。`respond(body)` 必须显式提供。可选 [Responses 传输](../memory/dreaming/transport.mjs)仅允许官方目标、指定模型、store=false，不自动重试。生产使用前自行确认价格、跨场日月预算、聊天优先锁、超时与隐私。每场独立 32 字节密钥分离保存，AES-GCM 绑定用途、档案、阶段、run。用 [解封接口](../memory/dreaming/dream-draft.mjs)时重新检查阅读与来源权限。commitOnce 应在一次事务复查授权、写加密进度和原稿，按 run 去重并结算。被拦截手记留在加密草稿，合格手记可独立归档。保留 notes 的来源和修订关系，按生成时间建立独立索引，禁止自动写入事实库。

## 实现边界

原系统曾在真实手动运行中读取获准资料、生成手记并尝试跨会话回读。近期提示与按需召回曾灰度使用。这里提取了阅读、预算、模型循环、证据与加密原语。离线测试用合成回包验证早期月份选择、窗口复用、撤权、零产出及恢复，无法证明模型会自主选择某个主题。真实模型、生产定时、账本服务、书架、跨端投递和语义反思检索没有默认接入。目录同步、做梦调度、聊天回流分别授权。首次通知不表示永久记住，历史仍需独立查阅。
