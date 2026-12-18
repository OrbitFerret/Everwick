# 压缩水位与恢复

[Everwick](../README.zh-CN.md) · [English](compaction.md)

## 设计与数据流

```text
已覆盖 [0,a) → 取旧压缩项 ─┐
新增候选 [a,b) → 完整问答 ─┴→ 计数 → 压缩 → 重新计数
                                       ↓ 通过校验并保存
近期原话 [b,n) ───────────────────→ 新压缩项 + 近期原话
失败且费用可核对 → 旧有效压缩项 + [a,n) 或全部原文
```

压缩只替换下一次模型请求中的历史表示。按房间、模型和配置版本保存 `{covered, digest, items, tokens}`。`covered` 以完整问答对计数，区间左闭右开。`digest` 覆盖有序的消息标识、原话、回复版本、图片存在标记及可用的引用和时间字段。`items` 是服务端返回的可续接对象，原样保存加密字段。禁止把它改写为用户消息。

每对估算为两条文字的 o200k 分词数加 32。`outside` 包括固定资料、工具、本轮动态请求和可见图像额度。用水位 `W` 触发压缩，用模型容量约束最后请求。复压要求新增部分足够大，避免一到水位就每轮付费。

### 核心流程（伪代码）

```text
state = load_if_valid_range_digest_and_items() or {covered:0, items:[], tokens:0}
selected = state
n = count(pairs)
a = state.covered
b = n
while b > a and (tail_pairs(b) < 10 or tail_tokens(b) < 12000 or first_visible_image_index_or_n < b):
    b -= 1
while b > a and state.tokens + estimate(pairs[a:b]) > W: b -= 1
estimated_source = state.tokens + estimate(pairs[a:b])
source = state.items + text_items(pairs[a:b])
extra = tail_tokens(b) + outside
eligible(x) = x + extra >= W and (a == 0 or x - state.tokens >= W/2)
if b > a and eligible(estimated_source) and fits_wire_and_budget:
    reserve_batch()
    before = count_tokens(source)
    if eligible(before):
        result = compact(source)
        after = count_tokens(validated_items(result))
        if 0 < after <= 12000 and after < before:
            candidate = {covered:b, digest:digest(pairs[0:b]), items:result.items, tokens:after}
            if persist(candidate): selected = candidate
settle_known_usage_or_stop_if_uncertain()
return selected.items + pairs[selected.covered:n]
```

## 启用条件

默认不设置 `watermark`。以下片段仅示例如何为当前问题和工具续接留出容量，日、月预算单位为微美元，需按自己的渠道配置。

```js
{
  contextLimit: 128000,
  watermark: 64000,
  compressionBudget: {day: 200000, month: 1000000}
}
```

水位可选 64,000、128,000、200,000 或 250,000 tokens。供应商需支持 `/responses/input_tokens` 和 `/responses/compact`。压缩单独使用 `compressionBudget`。8,000 输出 tokens 用于费用预留，接口并未强制该输出上限。计数按免费假设处理，启用前请核实。

## 压缩窗口的生命周期

1. [压缩模块](../hearth/compaction.mjs)校验覆盖轮数和历史指纹。历史足够时，保留至少 10 轮且至少约 12,000 tokens 的近期原话，当前可见图片所在轮次及之后的消息也留在原文区。
2. 触发估算包含候选区以外的上下文。复压还要求新增可覆盖内容至少达到水位的一半。服务端先计数，再压缩并重新计数，整段请求共用 12 秒期限。
3. 新结果必须结构有效、比压缩前短且不超过 12,000 tokens。宿主另存覆盖范围、指纹、结果和计数。编辑或重生成改变覆盖区时，不再复用旧窗口。只改变近期原文时，较早的窗口仍可能有效。

查看聊天结果中的 `compression` 与 `usage`。无法压缩时，尽可能复用有效窗口或原始历史，仍需满足 `contextLimit`。压缩窗口不附加显式滚动断点。费用不明时停止本轮，先查[请求收据](reliability.zh-CN.md)。

## 验收示例

- `W=64000`，旧状态 6,000 tokens，新候选 31,999，其他输入 27,000。虽然合计超过水位，仍不复压。新增达到 32,000 后再用实际计数核对。候选还包括旧状态，不能把旧原文再加一遍。
- 源 JSON ≤ 8 MiB。前计数上限为 `ceil(估算 × 1.05) + 1024`，再留 512 输入且总预留不超过 272,000。后计数检查上限 24,000。响应须为 `response.compaction`，只接受用户或助手消息与含非空 `encrypted_content` 的压缩项，至少一个压缩项，结果数组 ≤ 96,000 字节。
- 返回 12,001 tokens、没有缩减或请求超时都不能推进覆盖。旧状态失效则从第 0 对恢复。费用已知时照实结算，即使未采纳结果。容量不足时拒绝回答请求，不静默裁掉近期原话。
