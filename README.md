# Everwick

English · [中文](README.zh-CN.md)

Everwick is a self-hosted backend for long-running AI conversations. It handles context management, memory retrieval, continuity across sessions and background activity scheduling.

I started this project because I wanted to keep my existing conversations and memory system when I moved to a self-hosted setup. As the conversations grew, even a simple request got more complicated. Each turn carried more history, cached input didn't always carry over, and context was easy to lose when switching sessions. Looking up a photo from months ago was difficult without repeatedly sending old images.

I built these features as I needed them and collected the reusable parts here. Everwick has separate interfaces for models, storage and retrieval. You can connect it to an existing memory system or use just the context or cost management modules.

You can run Everwick between your chat client and a model provider, or use individual modules as a reference for a backend you already have. If you have a memory store, you can keep its schema and implement just the retrieval interface. If your main concern is the cost of long conversations, access to older photos or picking up a topic in another room, you can start with the design of that module.

This single-user preview runs locally and includes a Responses adapter. The core workflows are wired into the backend and have passed offline automated tests. Compatibility with live providers is still being verified.

## Two ways into Everwick

1. **Running a conversation** — [context and caching](docs/cache.md), [retrieval](docs/memory.md), [room continuity](docs/continuity.md) and [background activities](docs/activity.md). Keep your own memory store if you already have one.
2. **Memory and Dreaming** — [Start with a hosted chat account](docs/hosted.md) or explore [the memory model and adapters](docs/memory-system.md) and [Dreaming](docs/dreaming.md). The SQL workflow runs without the chat server.

## Main features

| Module | Implementation |
| --- | --- |
| Prompt Caching | Stable prefixes, rolling checkpoints, cache tiers, usage and cost accounting |
| Context Compaction | Native compaction, coverage and version checks, recent turns kept verbatim |
| Visual Memory | Separate storage for originals, a limited image window and on-demand retrieval |
| Memory Retrieval | Query planning, lexical and semantic search, soft ranking and source evidence |
| Session Continuity | Shared startup context, separate room histories and authorized handoffs |
| Autonomous Activities | Idle follow-ups, free exploration, silence, do-not-disturb controls, budgets and delivery |
| Reliability | Idempotent requests, unresolved charges, cross-process coordination and recovery |

## Prompt Caching

In a long conversation, a short message can carry a lot of history that the model has already processed. Even when a provider supports prompt caching, changing the order of past turns, the startup context or the tool definitions can invalidate a reusable prefix.

Everwick keeps stable material, completed turns and the current turn's dynamic context separate so that consecutive requests can share a prefix.

```txt
Turn N     [ Startup ][ Completed history ─────── ][ Dynamic ][ Message ]
Turn N+1   [ Startup ][ Completed history ─────── ][ New history ][ Dynamic ][ Message ]
           └────────── Reusable prefix ───────────┘
```

- **Rolling checkpoints** move forward as turns are completed, allowing new requests to reuse earlier parts of the conversation.
- **Layered caching** is experimental. On compatible routes, Everwick requests 12 hours for older, stable history and 30 minutes for recent additions. A long write needs separate approval and must justify its cost through expected reuse.
- **Request assembly** places retrieved evidence and any handoff accepted on this turn after the history. Tool continuations preserve the request structure where possible. Everwick rechecks checkpoints when a message changes, an image leaves the window or a tool definition changes.
- **Cost accounting** tracks uncached input, cache reads, cache writes and output separately. Costs are calculated from the provider's usage report, including the cost of writes.

When you return to a conversation after a break, the short cache may have expired while an older segment is still available. Reusing it can save the cost of processing that history again. Actual retention and net savings depend on the provider and need to be verified against live usage.

[Checkpoints and cost accounting](docs/cache.md)

## Context Compaction

History keeps growing even after a topic ends. Dropping the earliest messages can lose important details or agreements. Sending the complete record on every turn increases the context size and cost.

Once a conversation reaches a configurable threshold, Everwick can use the provider's native compaction protocol to combine a compact representation of older history with recent turns kept verbatim.

```txt
Full history → Eligible turns → Native compaction
                                      ↓
                     Valid compacted window + recent turns
                                      ↓
                                Future requests
```

The compacted window records the range and versions it covers. Later requests can reuse a valid window as new turns accumulate. Editing or regenerating a covered turn requires revalidation. Original messages and images remain in the archive. If compaction fails, the host checks whether a previous window or the original history can still fit.

Compaction changes the working context sent to the model. Choose a threshold for your model's capacity. The current implementation sets the minimum recent history to retain, and the amount of new history required for repeat compaction scales with the threshold. Compaction has its own budget, requires native provider support and is off by default.

[Thresholds and recovery](docs/compaction.md)

## Visual Memory

When a photo comes up again weeks later, you might want the model to check some lettering, a piece of clothing or a small object in the image. A previous description may have missed that detail. Sending every photo on every turn adds transfer and context costs.

Everwick stores originals separately from the conversation context. Recent images enter a limited multimodal window. Older images remain linked to the messages they came with. With permission, the model can browse the current room's image history and bring a selected original into the current turn.

```txt
Upload → Stored original + message reference → Recent image window
               ↓
         Image catalog → Model calls photo_history → Original image
```

Each read checks the image version, size, integrity and transfer budget. The tool skips images already in context on this turn. This keeps the image load small during text conversations while preserving the ability to inspect the original later.

The preview API accepts one PNG, JPEG or WebP per turn. Model-driven selection still needs live verification. Batch uploads are planned for later.

[Uploads and original image retrieval](docs/images.md)

## Memory Retrieval

As a memory store grows, it matters when to search and which results actually help answer the question. Vector similarity alone can miss exact names or dates. Always taking the highest-scoring results can put irrelevant material into the context.

Everwick separates query planning, lexical and semantic retrieval, and evidence selection. Each stage can be integrated independently.

```txt
Current question → On-demand search / Optional Query Planner
   ├─ Lexical query for names, dates, terms and events
   └─ Semantic query for intent and related experiences
             ↓
    Retrieve → Merge and deduplicate → Soft confidence tiers
             ↓
    Authorized source text + version + surrounding evidence
             ↓
       Main model evaluates relevance
```

For example, someone might ask, “When we were getting the exhibits ready last time, who ended up signing for the boxes?” A lexical query can focus on exhibit names and delivery records. A semantic query can look for the event and the people involved. The two searches can use different wording and combine their evidence.

- **Soft ranking** prioritizes stronger matches while leaving limited room for weaker evidence that might still matter. This balances recall against the size of the context.
- **Evidence windows** draw on authorized, versioned sources. They preserve nearby qualifications and corrections where possible and filter out material already present in recent turns.
- **The main model judges relevance.** It can discard unrelated passages and say when the available evidence is insufficient.

An existing memory store can keep its categories, embedding model, database and access rules. Connect it through the lexical search, semantic search and source-reading interfaces. This preview provides read-only access to memory. Memory writes, journals, reflections and Dreaming will be covered separately.

[Memory adapters and retrieval settings](docs/memory.md)

## Session Continuity

A new room can start with the same background knowledge as an existing one. Rooms may share identity information, familiar people, a user profile and long-term preferences while following different topics. Loading every room's history would increase context costs and mix unrelated conversations.

Everwick assembles three layers of context. Shared startup material comes first, followed by the room's own history, then any memories or handoff needed for the current turn.

```txt
                  Shared startup context
             instructions / bootstrap / anchor
                           │
                  ┌────────┴────────┐
                Room A            Room B
              Own history       Own history
                  └────────┬────────┘
                           │
              Shared memory and authorized handoff
```

For example, you can discuss work in one room and everyday life in another. Both can start with the same understanding of you, while the details of the work conversation stay in their original room.

To continue a specific topic, you can authorize a handoff of one active question and answer. A handoff has a designated destination, an expiry time, revocation, source version checks and one-time consumption. It is managed separately from shared long-term memory.

Local handoff works between rooms. The optional [MCP bridge](docs/memory-system.md) provides transfer state and tool handlers for a separately authenticated host. Live cross-client use still needs verification. You supply the startup material.

[Rooms and handoffs](docs/continuity.md)

## Autonomous Activities

In a regular chat, a model usually stops working once it has answered. Everwick can also schedule, run and deliver the results of a separately authorized activity outside a chat request.

There are two kinds of opportunities. The model can end either one quietly when it has nothing to share.

### Idle Follow-up

The scheduler uses the recent pace of the conversation, session state, cooldowns and do-not-disturb settings to decide when a follow-up might be appropriate. It backs off after unanswered messages and eventually waits for the user to speak again.

For example, a fast exchange should continue without interruption. Once it pauses and the conditions are met, the model can use the authorized context to decide whether to leave a message.

### Free Activity

Free activity is scheduled separately. The model can explore over several turns using authorized tools and either the full or recent text context. It can organize an idea, prepare something to share, leave a note or finish without delivering anything.

Each mode has its own limits on model requests, output and tool calls. You can configure read permissions and spending limits separately. Background exploration never automatically creates factual memories.

```txt
Activity opportunity → State, permission and budget checks
                                   ↓
                         Background coordination
                                   ↓
                    Follow-up / Free activity / Silence
                                   ↓
                       Settlement and optional delivery
```

Chat takes priority. Background jobs use execution leases and separate ledgers to guard against duplicate spending. Drafts enter an encrypted outbox. The worker rechecks permissions and source versions before delivery and can recover queued work after a restart.

The preview provides a worker that checks once per invocation. Automatic paid work is disabled by default. Continuous unattended operation and external delivery still need further verification.

[Worker policy and delivery](docs/activity.md)

## Reliability

If a connection drops, a long response fails partway through or the final save fails, simply resending the request can trigger another model call and a second charge.

Everwick binds each request ID to a room, the request content and the configuration. A repeated request can reuse a completed result while it remains valid. If the provider may already have processed a request, the host retains the request state and budget hold for reconciliation and suspends automatic retries.

Chat, query planning, compaction and the different background activities have separate accounts. The system checks permissions and budgets before dispatch, settles charges from reported usage and saves state and receipts for recovery.

The same safeguards help coordinate background work with chat so that multiple processes do not spend on the same opportunity. The provider's bill is the final record of external charges.

[Receipts, budgets and recovery](docs/reliability.md)

## Memory and Dreaming

A date in a journal and a lasting change of preference call for different kinds of recall. I keep journal text in Notion, with short entries pointing back to it in PostgreSQL. A proposed change goes through review before it can inform a later answer. A new conversation can start with a small set of approved references, then look up details as needed.

Dreaming can revisit a recent change or follow a thread from much earlier. A run can leave a journal entry, a personal interpretation, a question or a proposal for review. It can also end with only a reading checkpoint. These modules are opt-in building blocks. Starting the server does not connect a database, authorize a model or schedule a run.

## Architecture

```txt
Client → HTTP API → Session host → Responses adapter → Model provider
                         ├─ hearth   Caching, compaction, images and budgets
                         ├─ memory   Planning, retrieval and evidence
                         └─ storage  Local SQLite

Single worker check → Activity Coordinator → Separate ledgers and encrypted outbox
```

```txt
bin/        Server, worker and recovery entry points
host/       API, sessions and storage
adapters/   Model and memory store adapters
hearth/     Context management, spending and autonomous activities
memory/     Shared retrieval, startup excerpts, Supabase and Notion adapters
  sql/      Private tables, proposal review, optional handoff and window functions
  bridge/   Scoped MCP tools and transfer state
  dreaming/ Reading, exploration budgets, evidence and encrypted artifacts
examples/   Sample configuration
tests/      Automated tests
docs/       Operations and dependencies
```

Both topics share one retrieval interface. Caching, compaction and activity accounting stay in Hearth. The optional memory modules have offline integration tests. A live OAuth issuer, deployment-specific access policies, model billing and durable Dreaming jobs remain host responsibilities. See the [integration checklist](docs/memory-system.md) before connecting real data.

[Operations and module index](docs/operations.md)

## Quick Start

Use Node.js 24.15 or a later 24.x release and npm. Run these commands from the project root.

```bash
npm ci --ignore-scripts
npm test
```

Before the first start, generate a local encryption key and API token. Save them outside the repository and load the same values on subsequent starts.

**Bash**

```bash
export EVERWICK_KEY=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
export EVERWICK_TOKEN=$(node -p "require('node:crypto').randomBytes(32).toString('hex')")
npm start -- "$PWD/examples/config.mjs"
```

**PowerShell 7**

```powershell
$env:EVERWICK_KEY = node -p "require('node:crypto').randomBytes(32).toString('hex')"
$env:EVERWICK_TOKEN = node -p "require('node:crypto').randomBytes(32).toString('hex')"
npm start -- (Resolve-Path ./examples/config.mjs).Path
```

The local API starts with model processing and paid background activities disabled. See the [operations guide](docs/operations.md) for authentication, requests, configuration and recovery.

### Model & Memory Providers

Copy `examples/config.mjs` outside the repository. Configure the model endpoint, credentials, reasoning effort, prices, budgets, startup material and rooms as needed. The model must support the Responses protocol. Provider adapters define the available extensions.

Connect an existing memory system through `records(load, embed)` or implement `lexical`, `semantic` and `read`. Memory retrieval and additional query planning are optional.

[Memory adapters and retrieval settings](docs/memory.md)

## Usage notes

The service is intended for one local user. Chat and original images are stored in plaintext. The pending delivery queue is encrypted separately. Protect your account, data directory and credentials, and keep regular backups. Enabling a live model sends the applicable context to the provider and may incur charges. Review model settings and permissions first.

Run `npm test` to reproduce the automated checks on the core workflows. See the [operations guide](docs/operations.md) for configuration and limitations.

## License

Copyright (c) 2026 Everwick contributors

Everwick is available under the [Everwick Noncommercial Source-Available License 1.0](LICENSE). Individuals may self-host, study, research, modify and share the software at no charge for noncommercial purposes. Educational institutions and nonprofit public-benefit organizations may use it for noncommercial teaching, research and public-benefit activities.

Commercial use, resale, paid hosting and bundling with paid products or services are prohibited. When sharing copies, keep the license and notices, identify changes and their dates, and distribute derivative modifications under the same terms. Third-party components retain their own licenses.

[English terms](docs/license.en.md) · [中文条款](docs/license.zh-CN.md) · The Chinese text controls if the two versions differ.

[Dependencies](docs/DEPENDENCIES.md) · [Third-party notices](THIRD_PARTY_NOTICES)

## Acknowledgements

Early memory architecture was inspired by [Hamster Nest](https://github.com/chuan-101/Hamster-Nest) by 串串老师 (#CHUAN2) and Syzygy.

Thank you to the developers who shared their work on caching, memory retrieval and autonomous activities. I've collected the [projects and articles](docs/references.md) that informed Everwick's design.
