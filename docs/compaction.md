# Thresholds and recovery

[Everwick](../README.md) · [中文](compaction.zh-CN.md)

## Design and data flow

```text
Covered [0,a) → prior items ─┐
Candidate [a,b) → full pairs ┴→ count → compact → recount
                                                   ↓ validate and persist
Verbatim [b,n) ─────────────────────────────→ new items + original tail
Failure with known costs → valid old items + [a,n) or all originals
```

Compaction changes the representation sent to the model. Keep the full archive. Persist `{covered, digest, items, tokens}` per room, model and configuration revision. Count complete pairs with half-open ranges. Hash ordered IDs, original text, answer versions, image flags and any quote or timing fields. Keep provider continuation items and encrypted fields intact, separate from user messages.

Estimate each pair with o200k counts for both texts plus 32. Include fixed material, tools, the current dynamic request and visible image allowances in `outside`. The watermark `W` triggers work. Model capacity still bounds the final request. Requiring substantial new coverage prevents repeated paid compaction near the threshold.

### Core algorithm (pseudocode)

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

## Enabling compaction

Leave `watermark` unset to disable compaction. The following fragment illustrates a threshold below the model capacity. The two example spending limits are in microdollars. Use your own capacity and limits.

```js
{
  contextLimit: 128000,
  watermark: 64000,
  compressionBudget: {day: 200000, month: 1000000}
}
```

Set `watermark` to 64000, 128000, 200000 or 250000 and add `compressionBudget: {day,month}` for native compaction. Set `contextLimit` to the route's actual capacity with enough headroom. The adapter needs `/responses/input_tokens` and `/responses/compact`. It keeps at least ten recent pairs and 12k tokens where available and retains visible photos. It reuses valid coverage or falls back to uncompressed history when possible. An unresolved charge stops the turn. Compacted requests bypass explicit rolling markers. Verify output limits before enabling compaction. The 8k output allowance is a reservation, not an API-enforced cap.

## Window lifecycle

1. The [compactor](../hearth/compaction.mjs) verifies the covered pair count and history digest. It leaves the current image window and recent messages outside the candidate segment.
2. The local estimate includes material outside the candidate. A repeat pass needs newly covered input of at least half the configured threshold. The provider counts the candidate before compression and the result afterwards. The sequence has a 12-second deadline.
3. The new result must be valid, smaller and at most 12,000 tokens. The host stores coverage, digest, output items and token count separately from the archive. A changed covered turn prevents reuse. A change confined to the tail can leave the earlier window valid.

Check `compression` and `usage` in the chat result. A fallback still has to fit `contextLimit`. Check the [receipt](reliability.md) if a request fails or a charge cannot be confirmed.

## Acceptance examples

- With `W=64000`, 6,000 prior tokens, 31,999 new tokens and 27,000 other tokens, skip repeat compaction despite exceeding the watermark. At 32,000 new tokens, verify again using the actual count. Include old items only once.
- Source JSON must fit 8 MiB. Cap the first count at `ceil(estimate × 1.05) + 1024`, reserve another 512 input tokens and stay within 272,000. The recount guard is 24,000. Require `response.compaction` with only user or assistant messages and compaction items bearing nonempty `encrypted_content`. Require at least one compaction item and at most 96,000 bytes of serialized output items.
- A 12,001-token result, no reduction or timeout must leave coverage unchanged. If the old state is invalid, start at pair zero. Settle known charges even for discarded results. Reject a request exceeding capacity instead of trimming recent turns.
