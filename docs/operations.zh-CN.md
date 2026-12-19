# 运行说明与模块索引

[Everwick](../README.zh-CN.md) · [English](operations.md)

- [断点配置与费用计算](cache.zh-CN.md)
- [压缩水位与恢复](compaction.zh-CN.md)
- [图片上传与原图回读](images.zh-CN.md)
- [官端指南](hosted.zh-CN.md) · [记忆体系与 MCP](memory-system.zh-CN.md) · [Dreaming](dreaming.zh-CN.md)
- [记忆库接口与检索参数](memory.zh-CN.md)
- [房间配置与话题交接](continuity.zh-CN.md)
- [后台任务与投递](activity.zh-CN.md)
- [请求收据、预算与故障恢复](reliability.zh-CN.md)

## 设计与数据流

```text
本机客户端 → 身份和房间校验 → 请求登记 → 固定本轮配置
                                   ↓
               有效历史 + 可选交接和检索 → 压缩 → 标记缓存
                                   ↓
               预算预留 → 模型适配器 → 结算 → 工具续接 ─┐
                  ↑                 └─ 回答 → 原子提交 │
                  └───────────────────────────────────┘
独立后台检查 → 协调租约和独立账本 → 可选投递到本地收件箱
```

可以用其他语言或数据库实现同样的单用户服务。最小组合为认证入口、持久化存储、请求组装器、模型适配器。检索、交接、图片、原生压缩、显式缓存、后台活动均可独立关闭。不要将后台记录拼成对话历史。账户和请求标识由宿主或客户端指定，模型不能选择访问账户。

- 入口将令牌映射到一个账户及允许的房间。按请求 ID 和完整参数指纹登记，重复请求只复用同一绑定且仍有效的已完成结果。
- 存储至少提供按序读取有效问答、原子申请与结算费用、读取当前授权和提交回答。事务只覆盖本地状态变化，网络请求不持有数据库写锁。
- 适配器接收 `{model, instructions, input, tools, tool_choice, reasoning, max_output_tokens}`。返回 `{status, output, usage}`。历史由宿主持有，关闭服务端存储、自动截断和并行工具。模型输出、检索结果和交接文本均按不受信任的数据处理。

### 核心流程（伪代码）

```text
authenticate_and_authorize(room)
claim_id_or_return_existing_result()
history = active_pairs_excluding_replacement()
dynamic = resolve_requested_handoff_and_optional_prefetch()
window = valid_compaction_or_original(history)
input = bootstrap + anchor + window + current_message(dynamic, question, photo)
apply_cache_policy_once_to_completed_prefix()
usedOutput = 0
for step in 1..maxCalls:
    last = step == maxCalls or photo_already_read
    cap = min(output, totalOutput - usedOutput)
    require cap > 0 and input_bound + cap <= contextLimit and bytes <= wireLimit
    verify_grants_and_versions()
    reserve_then_call(tool_choice = "none" if last or no_tools else "auto")
    settle_verified_usage_and_add_output_including_reasoning()
    require completed and still_authorized
    if no_tool_call: require nonempty_answer_then_commit_and_return()
    require not last and exactly_one_allowed_call_and_fresh_call_id()
    input += provider_output + tool_result_with_matching_call_id
    recompute_input_and_wire_bounds()
on error: retain_unresolved_holds_and_expose_receipt()
```

启动项用 `developer` 角色，固定指令用 `user` 角色，之后依次放压缩项（如有）和仍可见的问答对。末尾只有一条当前用户消息。没有动态材料时直接用问题，有材料时把 `{context, question}` 序列化为文本，当前图片与该文本放在同一消息。工具返回使用 `{type:"function_call_output", call_id, output}`，保留上一轮完整输出。每次发送前重算输入上界，含 1,024 tokens 余量，并单独检查请求字节数。默认 `maxCalls=4` 包含所有回答续接，单次输出 2,048，累计 8,192。

## 本机启动

使用 Node.js 24.15 或更新的 24.x、npm 和支持 SQLite 文件锁的本地存储。按[快速启动](../README.zh-CN.md)安装锁定依赖并首次启动。配置模块会以代码形式执行，只加载自己信任的绝对路径，字段可参考[示例配置](../examples/config.mjs)。

首次启动命令每次都会生成新值。关闭终端前将 32 字节的十六进制密钥 `EVERWICK_KEY` 和至少 32 个字符的独立随机令牌 `EVERWICK_TOKEN` 保存到仓库外的凭据管理器。以后启动加载相同的值。账户和密钥绑定数据目录，断点和待投递队列使用不同的派生密钥。

示例使用当前用户主目录下的 `.everwick`。保护本机账户、数据库及 WAL 文件，停服后备份整个数据目录，恢复密钥分开保管。恢复演练使用同一账户和密钥，关闭供应商调用。

服务仅供单用户在本机使用。一个令牌可访问配置中的全部房间，不要直接暴露到公网。在另一个已加载相同令牌的终端运行以下命令，Bash 和 PowerShell 7 均可使用。

```sh
node --input-type=module -e 'const r=await fetch("http://127.0.0.1:8787/health",{headers:{Authorization:"Bearer "+process.env.EVERWICK_TOKEN}});console.log(r.status,await r.text())'
```

初始配置返回 HTTP 200 和 `{"enabled":false}`。令牌无效、Host 与监听地址不符或携带浏览器 Origin 请求头时返回 403。用 `npm run worker -- "$PWD/examples/config.mjs"` 可以检查后台任务是否处于禁用状态。Worker 每次只检查一次。

## 启用真实模型

将[配置模块](../examples/config.mjs)复制到仓库外，确认当前终端没有继承不需要的开关。

| 环境变量 | 用法 |
| --- | --- |
| `EVERWICK_BASE` | 带版本路径的 API 根地址，不含参数、片段或凭据。使用 HTTPS，仅 `127.0.0.1` 可使用 HTTP |
| `EVERWICK_MODEL`、`EVERWICK_EFFORT`、`EVERWICK_SECRET` | 模型 ID、该模型支持的推理强度和按需提供的供应商凭据 |
| `EVERWICK_RATES` | JSON 对象，`input`、`read`、`short`、`long`、`output` 均填每百万 tokens 的美元单价。若只区分输入和读取，两种写入价均填输入单价 |
| `EVERWICK_DAY`、`EVERWICK_MONTH` | 按 UTC 日、月计算的正整数微美元额度。1 美元等于 1,000,000 微美元，日限额不能超过月限额 |
| `EVERWICK_CHAT`、`EVERWICK_PROCESS` | 均为 `yes` 才允许聊天调用。启用后会外发相应上下文并可能付费 |

适配器使用非流式 Responses 请求、工具和加密推理续接，指定默认服务层级、关闭供应商存储与自动截断。选项不兼容时请求失败，不自动切换服务商或重试。

预留按最高输入单价和最大输出计算，实际按各类用量结算，推理 tokens 已包含在输出中。计数端点按免费假设处理。供应商额外开销可能超过预估，请另设供应商限额。自接的规划、向量与搜索服务需独立控制费用。

## 聊天限制

以下为宿主默认值，依次限制上下文 tokens、传输字节数、含工具续接的回答请求次数、单次输出及累计输出。查询规划和压缩单独预算。

```js
{
  contextLimit: 128000, wireLimit: 64 * 1024 * 1024,
  maxCalls: 4, output: 2048, totalOutput: 8192
}
```

## 本机 API

每次请求带 `Authorization: Bearer <本机令牌>`。POST 需使用 `Content-Type: application/json`，并指定配置内的 `room`，示例允许 `main` 和 `study`。可以先仅读取历史并打印状态码。

```sh
node --input-type=module -e 'const r=await fetch("http://127.0.0.1:8787/history",{method:"POST",headers:{Authorization:"Bearer "+process.env.EVERWICK_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({room:"main"})});console.log(r.status)'
```

开启模型处理后，以下请求体用于 `POST /chat`。`question` 上限为 32,000 UTF-8 字节。

```json
{"room":"main","id":"client_turn_0001","question":"What remains open from the last discussion?"}
```

| 接口 | 约定 |
| --- | --- |
| `POST /chat` | `id` 为 12 至 96 位字母、数字、下划线或连字符。返回 `answer`、回答请求次数 `calls` 和含辅助调用的 `usage`。相同请求与配置可复用仍有效的已完成结果 |
| `POST /receipt` | 提供 `id`，返回状态及各次调用的预留和已结算微美元金额。`paid: null` 表示待核对 |
| `POST /history` | 当前有效历史、收件箱及收到的交接信息。`available` 检查来源版本与有效期 |
| `POST /handoff` | 需开启 `handoff`，使用目标 `room`、来源 `origin`、`id`、`action`、`expected` 发布、忽略或撤回 |

编辑或重新生成时使用新 ID，`replace` 指向最新有效轮次的 ID，重新提交完整问题和所需图片。旧版本保留归档。结果不明时先查[收据与恢复流程](reliability.zh-CN.md)。

## 验收示例

- 关闭处理开关时健康检查仍可用，聊天返回 `disabled`，调用数为零。错误身份、主机头或浏览器 Origin 返回 403。业务拒绝通常为 409，未识别的网关错误为 502，结果不明先查原 ID。
- 触发一次工具后，第二次请求应保留第一次模型返回的全部输出项，包括加密推理项。只追加匹配 `call_id` 的工具结果，不伪造用户消息。工具参数最多 4,096 字节，调用 ID 最多 128 个字符。重复 ID 或最后一轮仍要求工具均停止。
- 在相同模型、配置与工具下发起四次回答请求，若每次用 2,048 输出 tokens，累计正好 8,192。查询规划和原生压缩可能另有调用。每次独立核对费用，失败不自动重发。
