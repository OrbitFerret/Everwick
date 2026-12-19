# 记忆的组织与接入

[English](memory-system.md) · [官端指南](hosted.zh-CN.md) · [检索细节](memory.zh-CN.md) · [Dreaming](dreaming.zh-CN.md)

```mermaid
flowchart LR
  N[Notion] -->|pointer + summary| D[Diary index]
  P[Proposal] --> Q[Review queue]
  Q -->|owner accepts| F[Reviewed memory]
  Q -->|archive or reject| A[Excluded]
  F --> W[Window]
  D --> W
  F --> R[Shared retrieval]
  D --> R
  N -->|authorized version| B[Read on demand]
  R --> C[Chat]
  W --> C
  B --> C
  C -->|explicit handoff| H[Other endpoint]
```

## 哪些内容值得一直带着

| memory_type | 含义 | 船坞里的例子 |
|---|---|---|
| root | 稳定背景，人工维护 | 两人共同管理修船工坊 |
| diary | 当天的叙述索引 | 五月九日的舵柄安装日记 |
| signal | 一段时间内仍影响选择的状态 | 塔梨最近改上周六的课 |
| milestone | 改变后续理解的转折 | 工坊首次独立交付整船 |
| fragment | 可具体重访的片段 | 小汀用旧帆补了一块遮阳棚 |
| open_loop | 已知但尚未办完的事项 | 等木料到货再做下一根舵柄 |

一次在周六上课是 Fragment。本人明确调整课表，才有依据提出 Signal。后者仍可能过期。一次事件不会因为多次被搜索就升级成偏好。Root 在问候时也有用，只有语义相似才命中会丢掉连续性。反过来，把所有片段长期塞进提示词会挤占当前对话，过时判断也会反复出现。这里把常驻摘录、按需检索和主动交接分开。

## 数据与审核

[基础表](../memory/sql/01-base.sql)沿用六类和独立维度。`temporary / active / permanent` 是稳定性，`inject_always / retrieve_only / archive` 是读取策略，`chat / notion / user_note / manual / auto / chat_candidate` 是出处，`normal / private / sensitive` 是隐私。置顶、重要度、情绪权重参与排序，两个权重范围 1–5。事项状态 `open / done / cancelled`。事件日、到期日、创建与更新时间分开。`source_url` 定位页面，日记的 `metadata.source_version` 表示 Notion 修订时间，数据库 `revision` 表示本行版本。两者都不能替代阅读进度。

初代 create_candidate_memory、get_review_candidates、review_candidate_memory 在同表使用 metadata.status、needs_review、candidate_reason、created_via、review_decision、reviewed_at、review_note。后续迁移新增来源 chat_candidate，公开版从建表时就包含它，使用新的函数签名，仅适用于新库。公开版用 [02](../memory/sql/02-review.sql) 重建权限边界。`ew_submit` 从 auth.uid() 找唯一档案，接受 signal、fragment、open_loop 和受限的 diary 提案。相同键不同内容报冲突。待审行是 `candidate` 且 `needs_review=true`，默认 private。`decide` 只交给可信数据库操作者，在同一事务行锁、检查版本并保存旧快照，再写决定、审核时间、说明、递增版本。`reviewed` 允许按策略召回，`archived / rejected` 移出召回，三者均结束审核。没有自动改写已通过事实的接口。另行登记的 `indexed` 只表示日记出处，不参与这条状态机。摘要限长无法证明它真是摘要，写入前仍需人审。

所有表开启 RLS，普通应用身份无私有表权限。公开函数固定搜索路径，普通读仅允许本人 normal、未归档、未过期、已通过或已登记的行，已结束事项排除。应用必须另外核对使用目的、房间和模型外发。管理员拥有项目权限，不能把 SQL Editor 交给模型。服务端应关闭正文和凭据日志，撤回后清理宿主已有动态摘录并更新上下文版本。

## 两种启动路径

- 初代官端换窗依次取 Root、最多 12 条关系核心、1 条连续性索引、2 条日记、4 条活跃 Signal、2 条未完事项。公开 [04](../memory/sql/04-window.sql) 对 Root 另设 4 条上限，连续性索引按更新时间，关系核心用 `metadata.section=relationship` 及 `bootstrap_order`，索引用 `section=map`。二者是人工选定的用途。换窗摘录最长 170 字。仅由管理员配置这些标记。
- 自建端由宿主单独装配自己授权的身份资料。[启动函数](../memory/bootstrap.mjs)接收已经筛选好的 Root 键清单、关系核心、Signal 和动态近况。核心不得缺失，按 ID 与规范键去重，Root、核心、Signal 分别取 150、170、150 码点，总参考块约 6000 码点。当前近况单独返回。各房间的历史留在各自房间。不要把两个启动包叠加，稳定段变化后刷新缓存版本。

## 连接已有后端

[配置模板](../examples/memory.env.example)不自动加载。只在服务端使用，项目 URL 无末尾斜杠。`cfg.account` 需匹配用户 UUID。给 `cfg.memory` 传入下方 memory。不要替换已运行宿主的账号标识，另设干净存储测试。

```js
import {supabaseMemory} from './memory/supabase.mjs';
import {notionPageReader} from './memory/notion.mjs';

// Dependencies below come from your authenticated server.
export function bind(config, session, policy) {
  const memory = supabaseMemory({
    url: config.supabaseOrigin, publishableKey: config.publishableKey,
    owner: session.userId, accessToken: () => session.currentToken(),
    authorize: (ctx, action) => policy.permits(session.userId, ctx.room, action)
  });
  const page = notionPageReader(config.readerToken, fetch, config.parentId);
  return { memory, readDiary: (id, version) =>
    page((pageId, rev) => policy.mayReadPage(session.userId, pageId, rev), id, version) };
}
```

`lexical` 在标题和正文做子串检索，`read` 按 ID 和版本复核。默认不建向量。自备语义端口可加同一套访问检查，复用[混合检索](memory.zh-CN.md)。小管家只规划与筛选，主模型可以丢弃全部命中。`window` 取 04，`submit` 只供明确同意后的写入路径。日记读取需另开只读 Notion 集成，只分享指定父页，按[页面 Markdown 接口](https://developers.notion.com/reference/retrieve-page-markdown)读取。前后复查权限、父页和版本，截断、未知块、附件或移出目录时拒绝。普通程序不主动抓取全文。

## 可选交接

[03](../memory/sql/03-handoff.sql)需要创建角色权限，独立登录应为非所有者、无 BYPASSRLS、继承 `ew_handoff` 的专用账号。管理员在 `bridge_bindings(principal,profile_id)` 绑定其数据库登录名与一个档案 UUID。不要用通用连接池角色或切换成共享组角色。撤回时先停用 OAuth，再删除绑定并结束连接。03 不影响基础流程。

从 [state](../memory/bridge/state.mjs) 与 [mcp](../memory/bridge/mcp.mjs) 分别导入 createBridge 与 mountHandoff。

```js
const operate = await createBridge(db, principals, resolveLocal);
mountHandoff(app, {resource: 'https://example.invalid/mcp',
  origins: [], authenticate: verifyAccessToken, operate});
```

`db.transaction(fn)` 必须独占同一连接，`tx.query(sql,params)` 返回 rows。principals 为服务端 Map，绑定值对应 `{profile,endpoint,actions}`，endpoint 是 official 或 hosted。resolveLocal 每次按档案、端、来源 ID、版本重新检查可分享性并返回时间、状态、版本、摘录。宿主提供 Fastify 兼容的 post 和独立 OAuth 验证，校验签名或内省、发行方、客户端、主体、resource、有效期及撤权，返回 `{endpoint:'official', binding, audience, expires, scopes}`，时间均用毫秒。按动作精确允许 `handoff:status/read/publish/resume/ignore/revoke`，例如只看版本仅给 `handoff:status`。不要自动把其他阅读、写入或整组权限映射过来。

读状态 → 人工指定最多 360 码点 → 携当前版本发布 → 另一端先读元数据 → 选择接续或忽略。24 小时到期，接续一次即清空摘录，发送端可撤回。官端靠明确快照，自建端再查活动版本。只有一个当前槽位。写入需要宿主确认，MCP 的提示标签不能替代确认。此模块不代办登录、续期或公网部署。

## 验收边界

运行 `npm ci --ignore-scripts` 和 `npm test`。单独检查第二专题可执行 `node --test tests/memory-*.test.mjs`。内存 PostgreSQL 执行迁移、权限隔离、提案状态、两端交接，测试替代 Auth 身份、HTTP 与模型回包。原系统有真实官端工具调用及自建端召回使用记录，公开适配器待独立联网验收。自动同步、生产调度与 OAuth 生命周期不随包部署。撤回接入时先停用适配器、撤销权限和会话，保留表与手记，恢复到测试过的备份另行演练。
