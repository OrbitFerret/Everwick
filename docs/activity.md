# Worker policy and delivery

[Everwick](../README.md) · [中文](activity.zh-CN.md)

## Design and data flow

```text
External tick → recover expired runs → pending draft?
      │                                 └─ yes → validate → inbox or suppress
      └─ no → timing and presence → deduplicate → lease and budget
                ↓                                   ↓
          skip without inference          authorized snapshot ⇄ model and tools
                                                     ↓
                                        settle → silence or encrypted queue
```

Scheduling needs event times and state only. Persist the last wake, last delivery, unanswered count and last acknowledgement per owner. Store mode, opportunity ID, conversation and policy revisions, hold, deadline and status per run. Decide timing and affordability locally. The model then decides whether to contact the user and may stay silent.

Measure from assistant completion to the next user message. Hash a stable seed, room, conversation revision and mode or time anchor into `u` in `[0,1)`. Repeated checks of one opportunity must produce the same draw.

### Core algorithm (pseudocode)

```text
if disabled or unauthorized: return disabled
recover_expirations()
if queued: reconcile_or_validate_delivery_once_and_return()
if no_history or busy or muted or closed or unavailable: skip
if unanswered >= 3 or in_cooldown: skip
if idle_enabled and eligible_reply and count(gaps) >= 2:
    due = last_activity + clamp(upper_median(gaps) * (3+u), minGap, maxGap)
    slot = ("idle", conversation_revision)
else if free_enabled and last_actor != user:
    anchor = max(last_activity, last_wake, last_contact)
    due = anchor + max(minGap, period * 2^unanswered * (0.85+0.30*u))
    slot = ("free", anchor)
else: skip
if now < due or cannot_claim(slot): skip
freeze_authorized_context_and_estimate_cost()
atomically_recheck_slot_and_reserve_or_skip()
while lease_live and snapshot_valid:
    remaining = totalOutput - used_including_reasoning
    if calls >= maxCalls or remaining < 16: stop
    final = finish_requested or calls + 1 == maxCalls or tools >= maxTools
    final = final or remaining - finalOutput < 16
    cap = min(maxOutput, remaining - (0 if final else finalOutput))
    local_tool_allowance = 0 if final else maxTools - tools
    check_input_bound_then_dispatch_and_update_counters(cap, local_tool_allowance)
    if valid_final_action_received: break
    validate_handles_and_affordable_continuation_before_reads()
    append_original_output_and_tool_results()
settle_known_cost_or_retain_unknown_hold()
if known_cost and permitted_nonempty_action_and_still_current: seal_and_queue()
```

### Concurrency and recovery

Claim a unique `(owner, job, slot)` and `(owner, opportunity window)` in one transaction. The first prevents duplicate runs. The second prevents idle follow-ups, free activity and keepalive from spending the same opportunity. Allow one running background job globally. Chat writes an active marker and changes a generation ID. Every second, renew the lease to 90 seconds from now only if the generation, idle state and permission still hold.

Mark expired leases with unresolved outcomes as `expired_unverified` and block new work pending reconciliation. The spending ledger has its own five-minute deadline. On expiry mark the run `unknown` and keep its hold. Settled runs can end silently, suppress delivery or queue an encrypted draft. On the next tick look up the run ID in the inbox first. Reconcile existing delivery or revalidate permissions and versions before delivery. A crash here never requires another generation.

## One check at a time

Run `node bin/worker.mjs /absolute/config.mjs` for a single check after providing a separate `background` object. Use the same account, data directory and key as chat. No task runs on server startup. The example's pause files are `pause-background` and `pause-chat` inside the data directory. Use separate grants. Stop the worker before changing policy and increment its revision. Automatic selection uses full history for idle and recent history for free activity. The following is a configuration outline with operator-supplied values.

```js
const background = {
  room, baseURL, secret, presence, budgets,
  policy: {
    enabled, revision, seed, model, effort, rates,
    idle, free, note, letter,
    context: {idle:'full', free:'recent'},
    grants: {
      idle: {process:allowIdle, full:true, read:[]},
      free: {process:allowFree, recent:true, read:['memory']}
    }
  },
  catalog, read, verify
}
```

`presence()` must report `{open,muted,presence}` from actual state. Only an open, unmuted room with `presence` equal to `available` qualifies. `budgets.idle` and `budgets.free` have independent `day` and `month` microdollar limits. Use a stable seed for randomized intervals. The host derives gaps from completed replies and subsequent user messages. A new chat can abort background work. Unanswered letters increase the delay. Three unanswered letters suspend contact.

Full context covers active text history. Recent context uses at most four pairs. Both include startup material. An image in the selected window or an excessive upper bound prevents execution. The window never shrinks automatically. Idle permits two calls and 2k cumulative output. Free activity permits six calls, 12k total and a reserved 4k final answer. Tool caps are two and ten. The worker can return `silent`, `note` or `letter`. A subsequent tick revalidates queued material and saves it once to the local inbox. No external messaging or fact writes.

`catalog(scope)` supplies up to 128 entries with `kind, handle, label, version, authorized, process`. `read(scope,call,{signal})` returns `{scope,kind,handle,version,authorized,text}`. `verify(scope,refs)` checks current versions and grants. Authorized read kinds are `memory`, `journal`, `dream`, `thread` and optional `search`. Search also requires `publicSearchApproved` and preauthorized public handles. There is no built-in network search adapter. The worker assumes 10,000 microdollars per search and reserves the search ceiling even with no adapter. Do not enable search unless your adapter can enforce that ceiling.

## Scheduling and limits

[Scheduling](../hearth/activity/control.mjs) uses metadata without reading the chat text. A gap over an hour starts a new cluster. Idle follow-ups require at least two intervals from the last seven user replies. The delay is three to four times the median, bounded by `minGap` and `maxGap` (12 and 80 minutes). Free activity uses `period` (180 minutes) with ±15% jitter. Set these values in milliseconds. Unanswered letters multiply the contact delay by two, then four. The third pauses contact.

| Mode | Requests | Output per request | Total output | Final reserve | Tools | Searches |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `idle` | 2 | 2,000 | 2,000 | 0 | 2 | 2 |
| `free` | 6 | 4,000 | 12,000 | 4,000 | 10 | 3 |

These are [code limits](../hearth/activity/budget.mjs). The worker budgets 12,000 dynamic input tokens in addition to the selected prefix, within the overall 128,000 ceiling. Admission uses cold input costs. The worker does not request 12-hour writes or assume cache sharing with chat.

Use `POST /history` to check `inbox` after a delivery. Protect the delivered copy as local plaintext. Pending drafts remain encrypted until processed. Permission, source version or conversation changes can suppress delivery. For uncertain reservations see [recovery](reliability.md).

## Acceptance examples

- The idle branch requires an assistant reply within `maxGap`, no wake since that reply and no unanswered letters. Gaps of 2 and 5 minutes use the upper median of 5. With `u=0.2` the opportunity starts at minute 16. Do not fall through to free activity while waiting. Enforce `minGap` after waking and, for unanswered letters, `period × 2^unanswered` since delivery.
- In microdollars, `C=ceil((prefix+12000) × max(input,short,read))` and `S=10000 × search cap`. Full reserve `F=ceil(C × call cap + total output cap × output rate + S + call cap)` includes rounding headroom. Free activity needs all of F. Idle needs at least `ceil(C + 2000 × output rate + S)` and holds the smaller of F and the remaining budget. Before idle tool reads, cover the next cold input and unused output too. The host bounds input conservatively with JSON bytes plus 512.
- After 7,000 output tokens in free activity, exploration can use at most another 1,000 while protecting 4,000. Disable tools on the final call, at the tool limit or with fewer than 16 exploration tokens. Stop with fewer than 16 total tokens left. Reasoning counts toward output. Tool text is capped at 65,536 bytes in aggregate.
- A run lasts at most five minutes and stops on UTC day or revision changes. Unknown charges retain holds and block that mode. Deduplicate by run ID. Seal with AES-256-GCM, a fresh random 12-byte nonce and authenticated run ID, owner and time. A crash after inbox insertion requires only a status repair. Only a delivered `letter` increases the unanswered count. A later user reply resets it. A `note` or silence leaves it unchanged.
