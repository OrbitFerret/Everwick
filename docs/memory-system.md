# Memory model and integration

[中文](memory-system.zh-CN.md) · [Hosted guide](hosted.md) · [Retrieval](memory.md) · [Dreaming](dreaming.md)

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

## What belongs in every session?

| memory_type | Role | Workshop example |
|---|---|---|
| root | Manually maintained background | Two people share a repair workshop |
| diary | Index into a day's narrative | May 9, fitting the rudder |
| signal | Current state that affects later choices | Tali recently switched to Saturday classes |
| milestone | A turning point | The first boat delivered independently |
| fragment | A specific recollection | Rin patched an awning with an old sail |
| open_loop | Known unfinished business | Make another rudder when the wood arrives |

Attending class one Saturday is a Fragment. A confirmed schedule change might justify a Signal. Even that can expire. Repeated retrieval cannot establish a preference. Root material matters even during a greeting, when a similarity search might miss it. Including every recollection would crowd out the conversation and repeat stale assumptions. Keep startup excerpts, retrieval and deliberate handoff separate.

## Data and review

[Base tables](../memory/sql/01-base.sql) keep independent dimensions. Stability is `temporary / active / permanent`, visibility `inject_always / retrieve_only / archive`, source `chat / notion / user_note / manual / auto / chat_candidate`, privacy `normal / private / sensitive`. Pinning, importance and emotional weight affect ordering. Both weights range from 1 to 5. Loops can be `open / done / cancelled`. Event date, due date, creation and update times differ. `source_url` points to a page. `metadata.source_version` records its Notion edit time. `revision` versions the database row. Neither measures reading progress.

The original RPCs create_candidate_memory, get_review_candidates and review_candidate_memory used metadata.status, needs_review, candidate_reason, created_via, review_decision, reviewed_at and review_note. A later migration added chat_candidate to the source enum. The public schema includes it from the start. This is a fresh install with different RPC signatures. [02](../memory/sql/02-review.sql) narrows access. `ew_submit` resolves a single profile from auth.uid() and accepts signal, fragment, open_loop and limited diary proposals. Conflicting payloads under one key fail. New entries have status `candidate`, `needs_review=true` and default to private. Operator-only `decide` locks the row, checks the revision and snapshots the previous record in the same transaction before writing the decision, time, note and new version. `reviewed` enables eligible retrieval. `archived / rejected` exclude it. Each closes review. No operation silently revises accepted facts. A directly registered `indexed` diary is a pointer outside this state machine. Length limits alone cannot verify that a summary omits verbatim content.

All tables use RLS. App roles lack direct table access. Public functions pin the search path and ordinary reads require the same owner, normal privacy, unexpired, unarchived, accepted or indexed content. Closed loops are excluded. Check purpose, room and model processing permission separately. Keep project administration away from model tools. Suppress body and credential logs. Clear dynamic excerpts and rotate context versions after revocation.

## Two startup paths

- The original hosted sequence included roots, up to 12 relationship entries, one continuity map, two diaries, four active signals and two open loops. [04](../memory/sql/04-window.sql) additionally caps roots at four and orders maps by update time. Operators mark curated relationship entries with `metadata.section=relationship` and `bootstrap_order` and maps with `section=map`. These are roles, not additional types. Excerpts stop at 170 characters.
- Self-hosted clients supply their own authorized identity separately. [The assembler](../memory/bootstrap.mjs) expects prefiltered root keys, relationship entries, signals and a current update. It requires core records, deduplicates by ID and canonical key, and takes 150/170/150 code points per root/core/signal within about 6,000 total. It returns current context separately. Histories stay room-local. Choose one startup path and rotate cache versions when stable inputs change.

## Connect your backend

The [template](../examples/memory.env.example) is server-only and never loaded implicitly. Use an origin without a trailing slash. Match `cfg.account` to the Auth UUID. Pass the returned memory port to `cfg.memory` in a fresh test store. Keep the account ID of an existing store unchanged.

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

`lexical` uses literal title and body substrings. `read` checks ID and revision. There is no default embedding job. Add an authorized semantic port to reuse [hybrid retrieval](memory.md). The optional steward proposes queries and filters evidence. The main model can reject all results. `window` reads 04. Call `submit` only after explicit approval. For full text use a separate read-only Notion integration shared with the designated parent. The [page Markdown](https://developers.notion.com/reference/retrieve-page-markdown) adapter checks grants, parent and version on both sides of the read and rejects moves, truncation, unknown blocks and unsupported media. No ambient crawl runs.

## Optional handoff

[03](../memory/sql/03-handoff.sql) requires role creation. Use a dedicated non-owner login per profile, without BYPASSRLS, inheriting `ew_handoff`. An administrator binds its database login name to one profile UUID in `bridge_bindings(principal,profile_id)`. Avoid shared pool identities and switching to the group role. Disable OAuth, remove the binding and close sessions to revoke. The basic workflow skips 03.

Import createBridge from [state](../memory/bridge/state.mjs) and mountHandoff from [mcp](../memory/bridge/mcp.mjs).

```js
const operate = await createBridge(db, principals, resolveLocal);
mountHandoff(app, {resource: 'https://example.invalid/mcp',
  origins: [], authenticate: verifyAccessToken, operate});
```

`db.transaction(fn)` must pin a connection. `tx.query(sql,params)` returns rows. principals is a server-side Map from binding to `{profile,endpoint,actions}`. Use official or hosted as endpoint. resolveLocal receives profile, endpoint, source ID and version and checks shareability, time, active state, version and excerpt on each use. Supply Fastify-compatible post and your own OAuth verifier. Verify signature or introspection, issuer, client, subject, resource, expiry and revocation before returning `{endpoint:'official', binding, audience, expires, scopes}`. Use milliseconds. Grant individual scopes with prefix `handoff:` and action status, read, publish, resume, ignore or revoke. For revision only, grant `handoff:status`. Never infer authority from other reading or writing scopes.

Check revision, select up to 360 code points and publish at that revision. The destination reads metadata and decides to resume or ignore. One slot expires after 24 hours. Resume clears the excerpt and consumes once. The sender can revoke. Hosted chat supplies explicit snapshots. Self-hosted sources are checked against live versions. Require confirmation before writes independently of MCP hints. Login, refresh and public hosting remain external.

## Verification boundary

Run `npm ci --ignore-scripts` and `npm test`, or `node --test tests/memory-*.test.mjs` for this topic. In-memory PostgreSQL runs migrations, isolation, review and handoff. Tests substitute the Auth subject, HTTP responses and model output. The original system has live hosted tool and self-hosted retrieval experience. The extracted adapters still need separate live acceptance. Automatic sync, production scheduling and OAuth lifecycle services are excluded. To disconnect, disable adapters and revoke access and sessions while retaining data. Rehearse backup recovery separately.
