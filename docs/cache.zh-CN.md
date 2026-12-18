# 断点配置与费用计算

[Everwick](../README.zh-CN.md) · [English](cache.md)

## 设计与数据流

```text
指令 + 工具定义 + 配置版本 → 前缀哈希初值
启动资料 → 固定指令 → 已完成轮次 → 本轮证据、交接、问题
             ↑          ↑             └─ 不参与断点选择
          固定位置   旧断点匹配 + 新断点 → 可选长写入
供应商回执 → 确认长写入       回答提交 → 推进滚动位置
```

目标是让相同历史在相邻请求中以相同顺序、相同字节出现。以账户、房间、模型、渠道和配置版本隔离状态。输入是启动资料、用户长期指令、有效问答对及动态尾部。输出是加好标记的请求副本和一个待提交的前缀指纹。历史库始终保存未加标记的内容。

同一问答对的两条消息携带同一个版本。按实际传输格式做确定性序列化，包含角色、内容、图片和版本。扫描到用户消息时截取哈希快照，先向前看一条，确认存在同版、非空的助手回复。图片参与哈希，但图文数组不作为文本断点。遇到不完整或错版轮次就停止扫描。

### 核心流程（伪代码）

```text
if implicit or compacted or invalid_layout: return unmarked_request
h = SHA256_stream(JSON([instructions, config_versions, ordered_tools]))
for item in [bootstrap, anchor]: h.update(JSON([label(item), item, null]))
for user, answer in contiguous_complete_pairs:
    h.update(JSON(["history", user, pair_version]))
    if plain_text(user): candidates.append(index(user), snapshot(h))
    h.update(JSON(["history", answer, pair_version]))
prior = find_by_fingerprint(candidates, saved_in_this_room)
next = last_or_none(candidates)
marks = unique_present(anchor, prior, next)
if layered and binding_and_clock_valid and not pending:
    target = ticket.index if live_ticket else approved_proposal_index_or_none()
    if eligible(target) and target != newest_eligible_index:
        read = live_ticket and fingerprint_matches
        write = not live_ticket and approved_and_funded and projected_savings > 0
        if read or write:
            if target not in marks and count(marks) == 3: remove(anchor)
            mark(target, ttl = "12h" if write else omitted)
            if write: persist_pending_ticket_before_send()
on matching_write_receipt:
    if long > 0 and short >= 0 and short + long == writes and 0 <= cached <= input_tokens - writes:
        confirm_long_write()
on_continuation: remove_long_write_ttl_only()
on_successful_turn_commit: if next exists: save(next.fingerprint)
```

长写入凭证与滚动位置分开保存。用本地密钥对作用域、费率、至断点为止的未标记前缀和该问答的版本做 HMAC-SHA256，另存位置、创建时间、审批 ID 摘要和待确认状态。12 小时从写入时算，读取不延长。过期后不得重用上次的审批 ID。时间倒退、绑定变化或活动凭证指纹不符时放弃分层，保留普通滚动策略。

## 选择策略

在[配置模块](../examples/config.mjs)设置 `cache`。默认的 `implicit` 不发送自定义字段。确认渠道支持后，`rolling` 会在 `prompt_cache_options` 中发送 `mode: 'implicit'` 与 `ttl: '30m'`，并在符合条件的用户文本上添加显式 `prompt_cache_breakpoint`。

`anchor` 是使用者配置的长期指令。[滚动逻辑](../hearth/rolling.mjs)考虑固定指令、仍有效的上次断点和最新可用位置，校验版本、前缀内容、指令与工具定义。当前问题、检索证据和已接受的交接放在历史之后。图片内容变化或移出窗口也可能改变前缀。启动资料或授权变化时更新 `revision`。使用压缩窗口时跳过显式滚动断点。

## 实验性长缓存写入

`layered` 需要自行实现同步审批查询，未批准时返回 `undefined`。以下为接口示例。

```js
{
  cache: 'layered',
  approveLong({room, versions, now}) {
    return lookupApprovedSegment(room, versions, now)
  }
}
```

- 每份提议使用唯一 `id`，`authorized` 和 `stable` 均为 `true`。`index` 从输入数组的 0 开始计数，跳过两条启动项，选取早于最后一个可用位置的历史用户文本。
- `tokens` 为 1,024 至 272,000，预计短缓存未命中次数 `misses` 至少为 1。预估净节省 `expectedNetMicros` 为正，`headroomMicros` 至少覆盖长写入。均使用整数。`validUntil` 为未来五分钟内的 Unix 毫秒时间戳。
- [分层逻辑](../hearth/layers.mjs)会独立比较多次短写入与一次长写入加后续读取的费用。校验房间、配置、渠道和前缀指纹后，先持久化待确认凭证，再发送 `ttl: '12h'`。只有分项回执确认长写入大于零才完成确认。待确认时阻止再次提升，指纹变化不能复用原凭证。后续读取和工具续接不重复附加长时标记，不自动续期或付费保活。

## 用量与对比

`usage.input_tokens_details` 提供 `cached_tokens` 和 `cache_write_tokens`，其下 `cache_write_tokens_details` 提供 `ttl_30m_tokens` 和 `ttl_12h_tokens`。显式策略需要写入总量或完整分项。正写入需要两个分项，数据不足或矛盾时可能保留费用预留。参见[计费代码](../hearth/pricing.mjs)和[恢复说明](reliability.zh-CN.md)。

```txt
ordinary = input - cacheRead - cacheWrite30m - cacheWrite12h
micros = ceil(ordinary * inputRate + cacheRead * readRate
            + cacheWrite30m * shortRate + cacheWrite12h * longRate
            + output * outputRate)
```

按样本内缓存读取 tokens 总和除以输入 tokens 总和计算加权读取占比。比较策略时固定模型、渠道、工具和授权历史，区分首次请求与续接，合计未命中、读写、辅助请求及输出费用。要判断 12 小时缓存能否带来净节省，需在相同请求序列和时间间隔下，比较仅用 30 分钟缓存与启用分层缓存的总费用。

## 验收示例

- 输入顺序为启动项 0、固定指令 1、两轮历史 2–5、问题 6。若位置 2 的指纹仍有效，标记 1、2、4。只换问题不会影响三者。改写第一轮并更新版本后拒绝旧指纹，仍可在 4 建立新断点。
- 设稳定段长 `T`，预期发生 `M` 次短写入，单价用微美元/token。预计节省为 `T × (M × short − long − (M − 1) × read)`。若 `M=2`、`short=1`、`long=2`、`read=0.1`，即使有审批也不升级。长写入回执丢失时保持待核对，禁止自动重写。
