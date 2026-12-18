# Checkpoints and cost accounting

[Everwick](../README.md) · [中文](cache.zh-CN.md)

## Design and data flow

```text
Instructions + tools + configuration revision → initial hash
Bootstrap → anchor → completed pairs → evidence, handoff, question
              ↑           ↑             └─ excluded from checkpoint selection
           fixed     prior match + newest → optional long write
Usage → confirm long write       Answer commit → advance rolling position
```

The goal is a byte-stable prefix across adjacent requests. Scope state by owner, room, model, route and configuration revision. Start with bootstrap material, a standing user instruction, active pairs and a dynamic tail. Return a marked copy of the request and a proposed fingerprint. Store unmarked history.

Give both messages in a pair the same version. Serialize roles, content, images and versions deterministically using the wire representation. Snapshot the running hash at the user item after checking that the next item is a nonempty assistant answer of the same version. An image array contributes bytes but cannot carry a text checkpoint. Stop at the first broken pair.

### Core algorithm (pseudocode)

```text
if implicit or compacted or invalid_layout: return unmarked_request
h = SHA256_stream(JSON([instructions, config_versions, ordered_tools]))
for item in [bootstrap, anchor]: h.update(JSON([label(item), item, null]))
for user, answer in contiguous_complete_pairs:
    h.update(JSON(["history", user, pair_version]))
    if plain_text(user): candidates.append(index(user), snapshot(h))
    h.update(JSON(["history", answer, pair_version]))
prior = find_by_fingerprint(candidates, saved_in_this_room)
next = last_or_none(candidates)
marks = unique_present(anchor, prior, next)
if layered and binding_and_clock_valid and not pending:
    target = ticket.index if live_ticket else approved_proposal_index_or_none()
    if eligible(target) and target != newest_eligible_index:
        read = live_ticket and fingerprint_matches
        write = not live_ticket and approved_and_funded and projected_savings > 0
        if read or write:
            if target not in marks and count(marks) == 3: remove(anchor)
            mark(target, ttl = "12h" if write else omitted)
            if write: persist_pending_ticket_before_send()
on matching_write_receipt:
    if long > 0 and short >= 0 and short + long == writes and 0 <= cached <= input_tokens - writes:
        confirm_long_write()
on_continuation: remove_long_write_ttl_only()
on_successful_turn_commit: if next exists: save(next.fingerprint)
```

Persist a separate ticket for the long write. Use HMAC-SHA256 with a local key to bind scope, rates, unmarked prefix through the selected item and pair versions. Store position, creation time, an approval ID digest and pending status. The 12-hour window starts at write time. Reads never extend it. Require fresh approval after expiry. On clock rollback, binding change or an active fingerprint mismatch, keep ordinary rolling behavior.

## Selecting a strategy

Set `cache` in the [configuration module](../examples/config.mjs). Start with `implicit`. This sends no custom fields. On compatible routes, `rolling` adds `prompt_cache_options` with mode `implicit` and TTL `30m`, plus explicit `prompt_cache_breakpoint` markers on eligible user text. The operator's `anchor` is a standing user instruction. The [rolling implementation](../hearth/rolling.mjs) considers the anchor, previous valid checkpoint and latest eligible position. It checks versions and prefix content, including the instructions and tool definitions.

The current question, retrieved passages and accepted handoff follow completed history. Changing a visible image or moving it outside the window can change the reusable prefix. Increment `revision` when startup material or grants change. Compacted windows bypass explicit rolling checkpoints.

## Experimental long writes

For `layered`, supply your own synchronous approval lookup. Return `undefined` if there is no approved segment.

```js
{
  cache: 'layered',
  approveLong({room, versions, now}) {
    return lookupApprovedSegment(room, versions, now)
  }
}
```

A proposal needs a unique `id`, `authorized` and `stable` true, a history user `index` starting at 2 before the latest eligible pair, `tokens` at least 1024, estimated `misses`, positive `expectedNetMicros`, `headroomMicros` covering the long write, and `validUntil` within five minutes in Unix milliseconds. The host checks the differential cost and stores a pending ticket before sending. A split receipt must confirm a positive long write. Pending tickets block promotion. Subsequent reads omit the long TTL. Missing write information can leave billing unresolved. No automatic renewal or paid warming.

`index` counts input items from zero, including the two startup items. `tokens` cannot exceed 272,000. The [layer controller](../hearth/layers.mjs) checks the prefix fingerprint and scopes tickets by room, configuration and route. The write request sets `ttl: '12h'`. A changed fingerprint cannot reuse that ticket. The estimated saving is the cost of the expected short writes minus one long write and the reads replacing the other writes.

## Measuring usage

The adapter reads `cached_tokens` and `cache_write_tokens` from `usage.input_tokens_details` and the split `ttl_30m_tokens` and `ttl_12h_tokens` from `cache_write_tokens_details` inside it. Positive writes need both split fields. Explicit modes require a write count or a complete split. A missing or inconsistent charge can leave a reservation open. See [pricing](../hearth/pricing.mjs) and [recovery](reliability.md).

```txt
ordinary = input - cacheRead - cacheWrite30m - cacheWrite12h
micros = ceil(ordinary * inputRate + cacheRead * readRate
            + cacheWrite30m * shortRate + cacheWrite12h * longRate
            + output * outputRate)
```

To compare cache strategies, use the same model, route, tool definitions and authorized history. Separate initial and continuation calls. Count cache reads, ordinary input, short writes, long writes and output from receipts. Compare aggregate billed cost including promotions, misses, auxiliary calls and writes. A checkpoint on the wire alone proves no savings. For the weighted read share, divide total cached reads by total input across the sample. To measure net savings from the 12-hour tier, compare total costs with 30-minute caching alone and with layered caching, keeping the request sequence and timing the same.

## Acceptance examples

- With bootstrap 0, anchor 1, history 2–5 and question 6, a valid prior fingerprint at 2 produces marks 1, 2 and 4. Changing only the question keeps all three. Editing the first pair and advancing its version invalidates the prior match but still permits a new mark at 4.
- For `T` stable tokens, `M` expected short writes and rates in microdollars per token, projected savings are `T × (M × short − long − (M − 1) × read)`. With `M=2`, `short=1`, `long=2` and `read=0.1`, decline promotion even with approval. A missing write receipt leaves a pending ticket and prevents automatic rewriting.
