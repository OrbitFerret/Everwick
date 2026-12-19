# 房间配置与话题交接

[Everwick](../README.zh-CN.md) · [English](continuity.md)

## 设计与数据流

```text
账户启动资料 ────┬─→ A 房间历史 → 选择一轮 → 发布版本 v
                └─→ B 房间历史 → 接受 v ────────┘
共享记忆按 B 权限检索 ─→ B 动态上下文 → 生成 → 提交前复查 v
                                       ├─ 有效 → 保存并消费
                                       └─ 已变 → 拒绝提交
```

将身份连续性与话题接续分开。共享启动资料提供跨房间稳定背景。只有目标房间主动接受一个有效版本时，才临时带入另一房间的一轮问答。这样无须复制两个房间的聊天记录。每个目标只保留一个交接槽，多个发布者竞争同一版本。

最小记录为 `{target, origin, turn, revision, status, expires}`。`turn` 是不可复用的来源轮次 ID，`revision` 是交接版本，`expires` 是 Unix 毫秒时间。若自建系统允许就地编辑，另存并比较来源内容版本。`available` 实时计算，不依赖清理作业。

### 核心流程（伪代码）

```text
on publish(target, origin, turn, expected) in transaction:
    require permitted_rooms and target != origin and active(origin, turn)
    require current_revision_or_null(target) == expected
    put(target, origin, turn, fresh_revision(), active, now + 24h)
on ignore_or_revoke in transaction:
    require active_slot and matching_origin and revision == expected
    update(status = action, revision = fresh_revision())
on accept(target, revision):
    require enabled and allowed and slot.active and now < expires
    require slot.revision == revision and source_turn_still_active
    append_quoted_exchange_to_dynamic_tail()
    generate_outside_transaction(recheck_before_each_send)
    in one transaction:
        require same_live_transfer_and_active_source and charges_resolved
        commit_target_answer_and_mark_consumed()
```

## 上下文边界

示例中的 `main` 和 `study` 属于同一账户。房间隔离各自历史，同一个令牌能访问两者。不同所有者应使用不同数据目录、密钥和账户。

[请求组装](../host/chat.mjs)中，`instructions` 设置模型指令，`bootstrap` 提供开发者上下文，`anchor` 承载用户长期偏好。随后按顺序加入本房间有效历史，动态证据和已接受的交接随当前问题传入。变更启动资料时更新 `revision`。[共享记忆](memory.zh-CN.md)需要分别检查房间权限。

## 交接一轮对话

开启 `handoff: true`。在 `main` 完成 `client_turn_0001` 后，用第一个请求体调用 `POST /handoff`。向 `POST /history` 提交 `{"room":"study"}` 查看 `transfer`。若 `available` 为真，将实际版本填入第二个请求体的 `accept`，调用 `POST /chat`。这几步中只有聊天请求会使用模型。

```json
{"room":"study","origin":"main","id":"client_turn_0001","expected":null,"action":"publish"}
```

```json
{"room":"study","id":"study_turn_0001","question":"What was the open question?","accept":"<revision>"}
```

每个目标房间保留一份当前版本。此前没有版本时才传 `expected: null`。后续发布、忽略 `ignore` 或撤回 `revoke` 均需传入当前 `expected` 版本和对应来源。若返回 `conflict`，重新读取目标状态后再决定是否操作。

交接只传递选中轮次的问题与回答文本，不开放跨房间原图读取。来源轮次被替换或超过 24 小时后，待接续内容失效。接续和目标房间的回答在[同一事务](../host/storage.mjs)提交，成功后只消费一次。撤回无法抹去已经生成的回答。可选的[跨端 MCP 模块](memory-system.zh-CN.md)使用独立槽位，在接续操作时消费，需要另接身份服务。

## 验收示例

- A 和 C 同时向空的 B 发布，均声明 `expected=null`。只允许一个成功。另一个收到冲突后不得自动覆盖。消费后保留版本，下一次发布也要带它。
- B 开始生成后，A 撤回或替换了原轮次。即使模型已经回答，也不能提交接续结果或消费新版本。已发生的调用仍需结算。普通生成失败且交接仍有效时，可以重新选择它。
- 到期时刻即失效。`POST /history` 可以返回旧元数据和 `available=false`，但不应凭此披露原文。每轮重新查询目标权限，不能从共享身份推导跨房间读取权限。
