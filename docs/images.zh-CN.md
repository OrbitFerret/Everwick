# 图片上传与原图回读

[Everwick](../README.zh-CN.md) · [English](images.md)

## 设计与数据流

```text
提交图片 → 校验 → 回答成功后原图与消息一起归档
                 ├─ 近期窗口 → 高细节图像 + 原话
                 └─ 更早历史 → 文本标记
工具请求 → 目录 → 临时句柄 → 核验并读图 → 只回答
```

把照片的存储寿命与进入请求的时间分开。每轮保留 `{room, id, seq, active, text, hasImage}`，原图表按不可复用的轮次 ID 保存 `{mime, bytes, sha256}`。同一存储只服务一个账户。编辑用新 ID 替代旧轮次，不让旧句柄指向新图。

`photos` 需在宿主和当前请求同时开启。未授权时不开放工具、不发送历史像素，带新图的请求直接拒绝。已授权时，最近窗口内的旧图随上下文进入请求。目录可列出近期图，但工具不能再次附加同一来源。

### 核心流程（伪代码）

```text
attached = image_ids_in_last_N_active_pairs_sent_this_turn()
require exact_arguments(op, handle) and photo_calls_this_turn <= 6
on list(cursor):
    rows = latest_four_image_turns_before(cursor, room, excluding_replaced_id)
    items = make_random_handles(rows[0:3], scoped_to_attempt)
    next = random_cursor_for(rows[2].seq) if count(rows) == 4 else null
    return items, next
on read(handle):
    row = resolve_in_this_attempt(handle)
    require unused_read and row.id not in attached and valid_size(row)
    mark_read_used()
    reserve(3200, 4 * ceil(row.size / 3) + 512)
    recheck_current(row)
    bytes = read_active_original(row.id)
    require length(bytes) == row.size and SHA256(bytes) == row.version
    recheck_current(row)
    append(provider_output, function_call_output(call_id, high_detail_image(bytes)))
    require continuation_fits and full_request_fits
    recheck_sources_and_grants()
    request_answer_with_tools_disabled()
```

## 上传一张图片

在配置和本轮 `POST /chat` 请求中同时开启 `photos: true`。以下示例读取本地 PNG，将 `body` 序列化为 JSON 即可提交。每次新对话轮次使用新请求 ID。

```js
import {readFileSync} from 'node:fs'
const body = {
  room: 'main', id: 'client_photo_0001', question: 'What does the sign say?',
  photos: true,
  photo: 'data:image/png;base64,' + readFileSync('./sign.png').toString('base64')
}
```

每条消息限一张 PNG、JPEG 或 WebP，使用 data URI，解码后最多 20 MiB，整个 HTTP 请求体最多 29 MiB。[宿主](../host/chat.mjs)检查 Base64 和文件签名，不验证像素解码安全性，请使用可信图片。编辑最新一轮时，如要保留图片，需一并重新提交。

## 读取较早的原图

后续请求可以只带 `photos: true`，允许近期窗口和 `photo_history` 工具读取。`imageWindow` 按此前轮次计算，包含纯文字轮次，默认 2，范围 1 至 6。更早的图片在历史中保留归档标记。图片进出窗口可能影响[缓存复用](cache.zh-CN.md)。

以下为模型先查目录、再读原图的工具参数，不需要额外的 HTTP 路由。

```json
{"op":"list","handle":null}
```

```json
{"op":"read","handle":"<handle from items>"}
```

目录只列出当前房间的有效历史，按时间倒序每页最多三组。翻页时把 `next` 传入 `list` 的 `handle`。原图句柄仅当轮有效。[读取模块](../hearth/photo.mjs)复核来源版本与指纹，阻止重复载入已附带的原图。每轮最多回读一张，之后只允许生成回答。设置 `maxCalls` 时要给查目录、读取与回答留出次数。

图片使用高细节输入，每张按 3,200 输入 tokens 估算。`imageTokens` 限制回读额度，`photoBytes` 限制编码后的续接数据，`wireLimit` 限制整个模型请求，默认 64 MiB。Base64 会增加体积，请同时核对传输容量和上下文余量。实际用量以供应商返回为准。

## 验收示例

- 目录只返回 `{handle,date,position}` 和下一页游标。以第 3 组序号作排他上界，不能用第四组做游标。读取前后复核房间、序号、位置、长度、哈希和授权，发送及落库前重查此前目录快照与来源。保留供应商原始输出中的推理项，结果必须匹配唯一工具调用 ID。
- 20 MiB 的图编码后仅图像数据就有 27,962,028 字节。传输按实际 JSON 字节检查，默认 `photoBytes = 4 × ceil(20 MiB / 3) + 128 KiB`。估算 tokens 时将图片 URL 置空再分词，每图另加 3,200，防止把 Base64 当作文字重复计费估算。
- 若最近两轮是纯文字，第三轮之前的图只保留标记。一次查目录、一次读图、一次回答至少需三次模型请求。默认 `maxCalls=4`，最后一次禁用工具，图像工具另限六次。跨轮复用句柄、目录后替换照片或超过传输上限都应停止回读。
