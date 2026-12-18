# 记忆库接口与检索参数

[Everwick](../README.zh-CN.md) · [English](memory.md)

## 设计与数据流

```text
预取规划 ─┐                  ┌─ 词法排序 ─┐
          ├─ 授权与用途检查 ─┤            ├─ 合并、分级
模型工具 ─┘                  └─ 语义排序 ─┘       ↓
主模型判断 ← 有界原文与位置 ← 复核当前版本和权限 ← 候选
```

输入是当前问题、有效历史、账户、房间、用途和可用检索接口。每次查询只返回有出处的原文窗口 `{id, version, range, units, grade, lanes, text}`。片段是待判断的资料，允许主模型全部舍弃。两种检索的原始分数不可直接比较，按名次融合，同时限制弱匹配所占位置。

未授权或当前问题明确拒绝回忆时跳过预取和工具。预览版只识别部分中文拒绝措辞，正式权限必须由调用方检查。预取规划器最多看到本轮前 1,024 个 UTF-16 单元及最近四条消息各前 600 个单元。`skip` 或结构无效的计划不产生预取结果，不能代替拒绝授权。`search` 将问题前 128 单元与最多两条短查询去重后分别送到两路。工具 `memory_search` 可另传不同的两个查询。

### 核心流程（伪代码）

```text
for each query, lane in enabled_lookups:
    hits = filter_authorized(lookup(query, lane, limit=20))
    discard semantic distances outside [0, 0.65]
    for rank, hit in enumerate(hits, start=1):
        key = (hit.id, hit.version)
        best[key, lane] = min(previous_or_infinity, rank)
        primary[key] |= lexical_hit or distance <= 0.40
score[key] = sum(1 / (60 + best[key, lane]) for each matched lane)
for key in first_20_sorted_by(primary DESC, score DESC):
    skip if id already emitted
    row = read_current_authorized_version(key)
    skip if missing, stale or deleted
    item = project_excerpt(row, terms, history)
    skip if empty or serialized_item_bytes > remaining_bytes
    emit(item) and debit budgets
    stop at 3 items or after emitting 1 weak item
before each send and commit: revalidate emitted rows or abort
```

## 可选的本地适配器示例

把已有记忆库的查询和回读函数绑定到下列接口。至少提供一路查询，回读函数必须能按版本检查权限。下方 JSON 为 `POST /chat` 请求体。

```js
export function connectMemory({lexical, semantic, read}) {
  if (typeof read !== 'function' ||
      ![lexical, semantic].some(fn => typeof fn === 'function')) {
    throw new TypeError('A read method and a search method are required')
  }
  return {memory: {lexical, semantic, read}, prefetch: false}
}
```

```json
{"room":"main","id":"client_recall_0001","question":"Which design did we choose?","recall":true}
```

[参考适配器](../adapters/records.mjs)按记录线性扫描。`load(ctx)` 返回 ID 唯一的记录，含 `text`、可选 `vector` 及以下字段。`embed(ctx,text,signal)` 返回不超过 4,096 维的有限非零向量。查询与记录需使用相同向量模型和索引版本。外部向量化需独立控制处理权限与费用。

```text
id, version, owner, rooms[], read=true, process=true, active=true, deleted=false
```

大规模数据可直接实现以下接口。每次操作复核 `ctx.owner`、`ctx.room` 和 `ctx.purpose`，聊天用途为 `chat`。

- `lexical(ctx,text,terms,limit,signal)` 和 `semantic(ctx,text,terms,limit,signal)` 可实现其一或两者。每路按相关性降序最多返回 20 项，附上述权限字段。语义结果应提供余弦距离 `distance`。
- `read(ctx,id,version,signal)` 按当前权限和版本返回原文 `text`，可带以 Unicode 码点计的起始 `offset` 与截断标记 `truncated`。外发和保存前会复核证据，已外发的内容无法撤回。

## 查询与证据限制

`recall: true` 允许按需调用工具。`prefetch: true` 还会在首次回答请求之前检索。默认按当前问题查询。若配置 `planner: 'model'` 和 `planningBudget: {day,month}`，规划会额外请求一次模型。也可自行实现 `planner({task,instructions,schema,input},signal)`，返回 `{intent,queries}`，意图为 `skip` 或 `search`，最多两条补充查询。

[检索模块](../memory/index.mjs)每次处理最多三组查询。工具可分别传入 `lexical` 与 `semantic`，各限 512 UTF-8 字节，不用的一路传 `null`。按 ID 和版本合并，每路仅取最佳名次贡献 `1 / (60 + rank)`，名次从 1 开始。

词法命中或余弦距离不超过 0.40 的结果优先。距离大于 0.40 且不超过 0.65 的纯语义候选至多一条。一次检索最多返回三段，序列化后的证据项合计不超过 4,800 字节。工具续接对重复查询组合和当轮已见证据去重。最终相关性由主模型判断。调整阈值需要修改检索模块并复测。

比较检索策略时，固定问题和来源版本，将证据 tokens 与模型输出、规划及向量费用分开统计。离线测试使用合成数据检查算法，实际模型表现需另行验证。

## 验收示例

- 用规范化、转小写、分词、去停用词后的最多 16 个词做匹配。按句切分原文，排除截断末句、空句、超过 240 个 UTF-16 单元或 420 UTF-8 字节的句子，以及去标点和空白后已出现在最近 8 条消息中的句子。
- 按不同命中词长度之和选中心句，同分取靠前者。没有词命中时，仅允许完整的单句来源。若同一行的下一句也能放入两个长度上限且未截断，连同限定或修正一起保留。位置按原始 Unicode 码点计算，`range=[start,end)` 加上来源偏移。返回 `match` 或 `candidate`。发送前复读验证正文、偏移、截断标记、版本及授权，不能只查 ID。
- 同一记录词法第 1、语义第 2，得分 `1/61 + 1/62`。重复同路查询不叠加。仅语义距离 0.40 属强匹配，0.65 可占一个弱位，0.66 排除。对“原定周五出发。后来改到周六。”查询出发时间，两句能容纳时必须一起保留。
