# Memory adapters and retrieval settings

[Everwick](../README.md) · [中文](memory.zh-CN.md)

## Design and data flow

```text
Prefetch plan ─┐                 ┌─ lexical ranks ─┐
               ├─ permission ────┤                 ├─ fuse and grade
Model tool ────┘                 └─ semantic ranks ┘        ↓
Model judgment ← bounded excerpts and offsets ← reread current sources
```

Inputs are the question, active history, owner, room, purpose and available search adapters. Return bounded source passages as `{id, version, range, units, grade, lanes, text}`. The model may reject all of them. Rank fusion avoids comparing raw scores from different retrieval methods. Limiting weaker hits protects the evidence budget.

Skip both paths when access is denied or recall is explicitly declined. The preview recognizes a limited set of Chinese opt-out phrases. Enforce actual permissions separately. The prefetch planner sees the first 1,024 UTF-16 units of the question and up to 600 per message from the last four messages. A `skip` or malformed plan yields no prefetch results and does not revoke tool access. For `search`, deduplicate the first 128 units of the question and up to two additional queries, using each for both lanes. The `memory_search` tool can supply two distinct queries.

### Core algorithm (pseudocode)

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

## Optional local adapter example

Bind the search and read functions of an existing store to this interface. Supply at least one search method and a version-aware, permission-checked read. The JSON is a `POST /chat` body.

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

Assign `memory` to your adapter. Use `recall: true` per request. `lexical(ctx,text,terms,limit,signal)` and `semantic(ctx,text,terms,limit,signal)` return up to 20 hits each. Implement either or both. Return a cosine distance for semantic results. `read(ctx,id,version,signal)` must recheck the same current permissions and return the source with `text`, optional code-point `offset` and `truncated` flag. Check `ctx.owner`, `ctx.room` and `ctx.purpose` before each operation. Every row must carry these fields.

```text
id, version, owner, rooms[], read=true, process=true, active=true, deleted=false
```

`records(load,embed)` in [the reference adapter](../adapters/records.mjs) supports a current record loader and optional query embedding function. Supply compatible vectors in each row and enforce the same embedding model and index version in the loader. Only synthetic tests contain sample records. The local adapter is a linear scan. For large corpora implement the port against your indexed store. The primary tier uses lexical hits or distance up to 0.40. At most one weaker semantic hit up to 0.65 can enter each three-passage result. To change the thresholds for your embedding space, edit the retrieval module and rerun its tests. The answer model judges relevance.

With `prefetch: true`, retrieval can also precede the first answer request. Without a planner this uses the question. Set `planner: 'model'` and `planningBudget: {day,month}` to request structured query planning from the configured model, or provide `planner({task,instructions,schema,input},signal)` returning `{intent,queries}`. Accepted intents are `skip` and `search` with up to two extra queries. One model plan costs one additional request. The tool path allows separate lexical and semantic strings. Evidence is rechecked before sending and before saving. A later revocation cannot retract already sent material.

## Query and evidence limits

The [reference adapter](../adapters/records.mjs) expects unique IDs. `load(ctx)` returns rows including `text` and optional `vector`. `embed(ctx,text,signal)` returns a nonzero finite vector with up to 4,096 dimensions. Set independent processing permissions and spending controls before using an external embedder.

[Retrieval](../memory/index.mjs) accepts up to three query pairs. Each string can use up to 512 UTF-8 bytes. Use `null` to omit a lane. Order hits best first. Each lane contributes its best reciprocal rank per ID and version, using `1 / (60 + rank)` with ranks starting at one. One lookup returns at most three passages and 4,800 bytes of serialized evidence items. Source offsets count Unicode code points. Tool continuations skip duplicate query pairs and passages seen in this turn.

To compare retrieval strategies, use the same questions and source versions. Count evidence tokens separately from model output, planning and embedding costs. The offline tests use synthetic data to check the algorithm. They do not measure live model performance.

## Acceptance examples

- Normalize with NFKC, lowercase, segment and remove stop words. Keep up to 16 terms per query. Split the source into sentences. Drop a truncated final sentence, empty sentences, spans exceeding 240 UTF-16 units or 420 UTF-8 bytes, and text already in the last eight messages after removing punctuation and whitespace.
- Choose the earliest sentence maximizing the summed lengths of distinct matched terms. Allow a zero score only for a complete single-sentence source. Include the next sentence if it is complete, on the same line and within both combined limits. Preserve the original text. Add the source offset to half-open Unicode code-point positions `[start,end)`. Return grade `match` or `candidate`. Recheck text, offset, truncation, version and grants when rereading.
- Lexical rank 1 and semantic rank 2 yield `1/61 + 1/62`. Repeated queries in one lane add nothing. A semantic-only distance of 0.40 qualifies as primary, 0.65 as weak and 0.66 is discarded. For “Departure was Friday. We later moved it to Saturday.” a departure query should keep the correction when it fits.
