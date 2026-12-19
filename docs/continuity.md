# Rooms and handoffs

[Everwick](../README.md) · [中文](continuity.zh-CN.md)

## Design and data flow

```text
Account defaults ─┬─→ history A → choose exchange → publish v
                  └─→ history B → accept v ──────────┘
Memory under B's permissions → dynamic input B → generate → recheck v
                                               ├─ valid → save + consume
                                               └─ changed → reject commit
```

Shared startup material preserves identity across rooms. A topic crosses rooms only when the target explicitly accepts a live revision. Resolving the selected exchange on demand avoids copying both transcripts. A single slot per destination serializes competing publishers.

Store `{target, origin, turn, revision, status, expires}`. Use an immutable source turn ID, a distinct transfer revision and an expiry in Unix milliseconds. For implementations with in-place edits, also bind and check the source content version. Compute `available` at read time, independent of any cleanup job.

### Core algorithm (pseudocode)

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

## Context boundaries

The example uses one account and two rooms, `main` and `study`. A room separates history within the same account. The bearer token covers both. Use a separate data directory, key and account for a different owner.

In [chat assembly](../host/chat.mjs), `instructions` sets the model instructions, `bootstrap` supplies developer context and `anchor` carries the user's standing preference. Active history follows in room order. Dynamic evidence and an accepted handoff accompany the current question. Update `revision` after changes. [Shared memory](memory.md) must check each room independently.

## Transfer one exchange

Enable `handoff: true`. After completing `client_turn_0001` in `main`, send the first body to `POST /handoff`. Inspect `transfer` with `POST /history` and `{"room":"study"}`. If `available` is true, substitute the actual revision in the second body and send it to `POST /chat`. Only the chat request uses a model.

```json
{"room":"study","origin":"main","id":"client_turn_0001","expected":null,"action":"publish"}
```

```json
{"room":"study","id":"study_turn_0001","question":"What was the open question?","accept":"<revision>"}
```

The target holds one current revision. Use `expected: null` only when no previous revision exists. For later changes, including `ignore` or `revoke`, send the current revision as `expected` with the corresponding origin. On `conflict`, reread the target before deciding whether to proceed.

Accept a live transfer with `accept` set to its revision on the next target chat. Only the selected question and answer enter that request. Consumption commits with the answer. A source replacement or 24-hour expiry invalidates pending access. Revocation cannot erase a prior response. The [storage transaction](../host/storage.mjs) transfers text only. A room handoff grants no right to read another room's photos. For transfers across clients, the optional [MCP bridge](memory-system.md) has a separate slot and consumes on resume. It requires an external identity service.

## Acceptance examples

- If A and C both publish to empty B with `expected=null`, only one can succeed. Do not overwrite automatically on conflict. Consumption retains the revision, which the next publisher must supply.
- If A revokes or replaces the source during generation in B, reject the answer commit and do not consume a newer revision. Account for calls already made. A failed generation leaves an otherwise valid transfer available.
- At the exact expiry instant, the transfer is unavailable. `POST /history` can return metadata and `available=false` without source text. Recheck the destination's permissions. Shared identity alone grants no cross-room access.
