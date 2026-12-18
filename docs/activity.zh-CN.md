# 后台任务与投递

[Everwick](../README.zh-CN.md) · [English](activity.md)

## 设计与数据流

```text
外部单次检查 → 恢复过期状态 → 有待投递草稿？
          │                          └─ 有 → 复核 → 收件箱 / 抑制
          └─ 无 → 节奏与免打扰 → 机会去重 → 租约和预算
                      ↓                            ↓
                跳过，零模型调用         读取授权快照 ⇄ 模型与工具
                                                ↓
                                       结算 → 静默 / 加密入队
```

调度只需要事件时间和状态。每个账户保存上次唤醒、上次投递、未回复数和最近确认时间。每次执行另存任务类型、机会标识、会话和策略版本、费用预留、截止时间、状态。将“是否到时”“是否能支付”“是否值得联系”分成三次判断。前两次由本地代码完成，最后一次允许模型选择静默。

只把助手完成到下一条用户消息的间隔计入样本。将稳定种子、房间、会话版本和模式或时间锚点做哈希，映射到 `[0,1)` 得到 `u`，同一机会重复检查时不能重新抽数。

### 核心流程（伪代码）

```text
if disabled or unauthorized: return disabled
recover_expirations()
if queued: reconcile_or_validate_delivery_once_and_return()
if no_history or busy or muted or closed or unavailable: skip
if unanswered >= 3 or in_cooldown: skip
if idle_enabled and eligible_reply and count(gaps) >= 2:
    due = last_activity + clamp(upper_median(gaps) * (3+u), minGap, maxGap)
    slot = ("idle", conversation_revision)
else if free_enabled and last_actor != user:
    anchor = max(last_activity, last_wake, last_contact)
    due = anchor + max(minGap, period * 2^unanswered * (0.85+0.30*u))
    slot = ("free", anchor)
else: skip
if now < due or cannot_claim(slot): skip
freeze_authorized_context_and_estimate_cost()
atomically_recheck_slot_and_reserve_or_skip()
while lease_live and snapshot_valid:
    remaining = totalOutput - used_including_reasoning
    if calls >= maxCalls or remaining < 16: stop
    final = finish_requested or calls + 1 == maxCalls or tools >= maxTools
    final = final or remaining - finalOutput < 16
    cap = min(maxOutput, remaining - (0 if final else finalOutput))
    local_tool_allowance = 0 if final else maxTools - tools
    check_input_bound_then_dispatch_and_update_counters(cap, local_tool_allowance)
    if valid_final_action_received: break
    validate_handles_and_affordable_continuation_before_reads()
    append_original_output_and_tool_results()
settle_known_cost_or_retain_unknown_hold()
if known_cost and permitted_nonempty_action_and_still_current: seal_and_queue()
```

### 并发与恢复

在同一事务内用 `(账户, 任务, slot)` 和 `(账户, 机会窗口)` 两个唯一键抢占执行权。前者防止同一任务重复执行，后者避免闲置续话、自由活动和保活同时使用同一机会。全局同时只能有一条运行中的后台任务。聊天开始时更新代号并写入活跃标记，后台每秒校验代号、标记和授权，成功才将租约续至当前时间后 90 秒。

租约过期且执行结果不明时记为 `expired_unverified`，暂停新任务直至核对。费用账本另设 5 分钟运行期限，超时转 `unknown`，保留预留。已结算的任务可以静默结束、取消投递或进入加密队列。下次检查先以运行 ID 查询收件箱，已投递则补记状态，未投递再复核权限和版本。这样即使投递中断也无需重新生成。

## 单次检查

服务启动不会安排后台活动。手动运行 `node bin/worker.mjs /absolute/config.mjs` 只检查一次。示例默认关闭，启用后可能产生费用。与聊天共用账户、目录和密钥，单独配置 `background`、授权和日月预算。示例支持在数据目录创建 `pause-background` 或 `pause-chat` 分别暂停。修改策略前停下 Worker 并更新版本号。

默认按闲置续话选完整上下文、自由活动选近期上下文。以下为配置结构，变量和函数由运行方提供。

```js
const background = {
  room, baseURL, secret, presence, budgets,
  policy: {
    enabled, revision, seed, model, effort, rates,
    idle, free, note, letter,
    context: {idle:'full', free:'recent'},
    grants: {
      idle: {process:allowIdle, full:true, read:[]},
      free: {process:allowFree, recent:true, read:['memory']}
    }
  },
  catalog, read, verify
}
```

`presence()` 按实际状态返回 `{open,muted,presence}`。仅在会话开放、未静音且状态为 `available` 时允许活动。`budgets.idle` 和 `budgets.free` 分别提供以微美元计的 `day`、`month`。使用稳定的 `seed`。聊天开始时可中止后台执行。

## 调度与限额

[调度判断](../hearth/activity/control.mjs)使用事件元数据，不读取对话文字。超过一小时的间隔划分新会话段。闲置续话从最近七个用户回复间隔中取至少两个，按中位数的三到四倍计算。`minGap` 和 `maxGap` 默认限制在 12 至 80 分钟。自由活动以 `period` 为基准，默认 180 分钟，上下浮动 15%。这些参数用毫秒。未获回复时联系间隔先翻倍、再增至四倍，连续三次未回复后等待用户。

| 模式 | 请求 | 单次输出 | 累计输出 | 最终预留 | 工具 | 搜索 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `idle` | 2 | 2,000 | 2,000 | 0 | 2 | 2 |
| `free` | 6 | 4,000 | 12,000 | 4,000 | 10 | 3 |

以上为[代码上限](../hearth/activity/budget.mjs)。完整上下文覆盖有效文字历史，近期模式最多取四轮，两者均含启动资料。在所选前缀外另计 12,000 动态输入 tokens，总量上限 128,000。所选窗口含图片或预算、容量不足时不自动缩短。按冷输入估算费用，不请求 12 小时长写入，也不假定与主聊天共享缓存。

## 工具和投递

`catalog(scope)` 最多提供 128 条 `{kind,handle,label,version,authorized,process}`。`read(scope,call,{signal})` 返回 `{scope,kind,handle,version,authorized,text}`。`verify(scope,refs)` 复核版本和授权。可按类型授权 `memory`、`journal`、`dream`、`thread` 和 `search`。

搜索需开启 `publicSearchApproved`，只使用预先授权且标记为 `public: true` 的公开查询句柄。没有内置搜索服务。每次按 10,000 微美元计，即使未接入适配器也按搜索上限预留。只有适配器能保证该费用上限时才启用。

模型可选择 `silent`、`note` 或 `letter`。待投递草稿加密保存，下次检查复核授权、来源和会话版本，再一次性写入本地收件箱，条件变化可阻止投递。通过 `POST /history` 的 `inbox` 查看，已送达副本按本地明文保护。不会向外部发信或写入事实记忆。异常预留见[恢复说明](reliability.zh-CN.md)。

## 验收示例

- 闲置分支还要求最后为助手回复、距今未超过 `maxGap`、本段未唤醒且无待回复来信。间隔 2 和 5 分钟取排序后较高的中位值 5。`u=0.2` 时第 16 分钟才有机会。命中该分支但尚未到期时，不转自由活动。至少间隔 `minGap` 才再唤醒。未回复时另要求距上次投递满 `period × 2^unanswered`。
- 预算用微美元，`C=ceil((prefix+12000) × max(input,short,read))`，`S=10000 × 搜索上限`。完整预留 `F=ceil(C × 请求上限 + 累计输出上限 × output + S + 请求上限)`，末项补舍入。自由活动须有完整额度。闲置至少有 `ceil(C + 2000 × output + S)`，预留剩余额度与 F 中较小者。读工具前还要能负担下一次冷输入和未用输出。宿主保守地以 JSON 字节数加 512 估算输入上界。
- 自由活动已用 7,000 输出时，下次探索最多 1,000，仍留 4,000。进入最后一次、达到工具上限或探索余量不足 16 时关闭工具，剩余总量不足 16 则停止。推理计入输出。工具文本累计最多 65,536 字节。
- 任务执行期限 5 分钟，跨 UTC 日或版本变化停止。未知费用保留预留并阻止同类新任务。投递以运行 ID 去重，AES-256-GCM 每次生成独立 12 字节随机数，认证运行 ID、所有者和时间。收件箱写入后崩溃，恢复时只补状态。仅成功投递的 `letter` 增加未回复数，之后用户回复清零。`note` 和静默不增加。
