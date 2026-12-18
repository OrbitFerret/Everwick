# 请求收据、预算与故障恢复

[Everwick](../README.zh-CN.md) · [English](reliability.md)

## 设计与数据流

```text
客户端 ID → 绑定校验 → 复用已完成结果 / 拒绝冲突
                  ↓ 新请求
                open → 预算预留 → 派发 → 结算 ─┬─ 工具续接 → 再预留
                  │                             └─ 原子存档 → done
                  └─ 中断 → 有未决预留？ → unknown / stopped
```

用两个独立的持久化记录回答两个问题。`attempt(id,room,binding,status,at,result)` 记录同一意图能否重用，`billing(id,attempt,lane,day,held,paid,usage)` 记录每次派发的费用。一个意图可能有多次模型请求。`paid=null` 与已确认免费 `paid=0` 必须区分。聊天、规划、压缩各有独立日月上限，账本按账户跨房间合计。

绑定指纹包含房间、问题、替换目标、交接版本、图片、召回与图片开关，以及账户、模型、渠道、配置版本、推理强度、启动资料和缓存策略。版本变化必须推进配置版本。用串行化写事务和唯一约束保护请求 ID、每房间唯一的进行中请求、每个有效历史位置。

### 核心流程（伪代码）

```text
in transaction:
    if id exists:
        require same_binding and done and still_active
        return saved_result
    require no_open_attempt(room)
    insert_open_attempt()
for each billable dispatch:
    hold = ceil(input_bound * highest_input_rate + output_bound * output_rate)
    in transaction:
        spent(period) = sum(paid if paid != null else held) in lane and period
        require spent(day)+hold <= daily and spent(month)+hold <= monthly
        insert_billing_row(held=hold, paid=null)
    reply = dispatch_outside_transaction()
    require valid_usage and 0 <= actual_cost <= hold
    settle_once_where_paid_is_null(actual_cost, usage)
in transaction:
    require all_settled and latest_versions_match
    save_turn_image_checkpoint_and_transfer_changes()
    set_attempt_done_with_result()
on failure: mark_open_attempt(unknown if any_unsettled else stopped)
```
## 聊天与后台的优先级

聊天开始时创建唯一活动标记并更新代际编号，结束时只移除自己的标记。后台仅在标记为空且没有进行中的请求时读取代际编号。检查失败按繁忙处理。用独立事务限制全机仅一个活跃后台租约，同时为账户、任务、机会编号建立唯一键，相关任务还需对同一机会窗口去重。

每秒检查一次，只在授权仍有效、代际未变且租约尚未过期时将其续到当前时间后 90 秒。聊天插入后即使很快结束，代际也已变化，后台应中止。已外发的请求不能假设免费。过期未核实的租约阻止后台抢占，结果不明的任务阻止同类重试。正常聊天不等待后台网络请求。

## 断线后先查收据

保留原请求 ID，在同一账户和房间向 `POST /receipt` 提交以下请求体。查询本身不调用模型。

```json
{"room":"main","id":"client_turn_0001"}
```

| 状态 | 处理方式 |
| --- | --- |
| `open` | 检查原进程是否仍在运行，避免另发一轮 |
| `done` | 读取历史，或在轮次仍有效时用同一配置和原请求取回结果 |
| `unknown` | 先核对未结算预留及供应商账单 |
| `stopped` | 查看失败原因及已结算项目，较早的工具轮次可能已经计费 |

[存储层](../host/storage.mjs)将请求 ID 与内容和配置绑定。`id_conflict` 表示绑定发生变化，`obsolete` 表示已完成轮次被替换，`busy` 表示房间里有进行中的请求。收到 `check_receipt_before_retry` 时先核对结果。新 ID 会创建独立尝试，可能再次计费。

## 费用与时限

`usage` 各项包含用途 `lane`、预留 `held`、实际结算 `paid` 和可用的用量明细。未结算的预留在重启后仍占用对应 UTC 预算。每次模型请求派发前预留，详见[费用计算](cache.zh-CN.md)。供应商已受理而本地尚未提交时，进程仍可能中断。本地去重无法保证远端恰好计费一次。

服务器接收 HTTP 请求的时限为 60 秒，供应商请求默认每次 120 秒，聊天整轮的中止信号为 300 秒。各自覆盖不同阶段，客户端断开不能证明远端已经取消。

## 离线恢复

停止 API 及全部 Worker，备份数据目录。使用实际的绝对配置路径检查未完成请求。

```sh
node bin/recover.mjs /absolute/config.mjs
```

只有在确认原进程均已退出后，才在该命令后追加 `--quarantine-offline`，关闭遗留请求并移除失效的聊天活动标记。操作保留未结算预留，不会核销供应商账单，也不会清理状态不明的后台租约。恢复运行前单独核对。

[后台检查](activity.zh-CN.md)与聊天共用本地存储，通过活动标记与租约优先保障聊天。当前协调仅限同机进程。备份恢复演练请使用隔离目录，并禁用供应商处理。

## 验收示例

- 金额用整数微美元。每百万 tokens 的美元单价等于每 token 的微美元单价。将输入拆为普通输入、缓存读、短写、长写，分别乘单价并加输出费用，合计向上取整。推理已包含在输出中。按预留时的 UTC 日和月归属。上限是应用侧准入检查，不能限制供应商事后扣款。
- 日限 100，已结算 60。两个房间同时申请 30，只有一个可获批。结算为 10 后可用 30。即使模型没有返回可用回答，只要用量可核对就保留结算。
- 派发后、结算前崩溃。重启时 `open` 可能还在，离线隔离后应为 `unknown`，预留仍占额度。相同 ID 不再派发。若已提交但客户端未收包，则相同请求取回已存结果，新增调用为零。
