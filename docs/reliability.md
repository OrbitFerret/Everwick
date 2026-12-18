# Receipts, budgets and recovery

[Everwick](../README.md) · [中文](reliability.zh-CN.md)

## Design and data flow

```text
Client ID → check binding → reuse result or reject conflict
                   ↓ new
                  open → hold → dispatch → settle ─┬─ tool → new hold
                    │                             └─ atomic save → done
                    └─ interrupted → unsettled hold? → unknown / stopped
```

Persist two independent records. `attempt(id,room,binding,status,at,result)` controls replay. `billing(id,attempt,lane,day,held,paid,usage)` accounts for each dispatch. One intent may result in several model requests. Distinguish `paid=null` from confirmed zero cost. Chat, planning and compression have separate daily and monthly limits pooled across rooms for one owner.

Fingerprint the room, question, replacement target, handoff revision, image, recall and photo flags, plus account, model, route, configuration revision, effort, startup material and cache strategy. Advance the configuration revision on policy changes. Use serialized writes and uniqueness constraints on request ID, the open attempt per room and each active history position.

### Core algorithm (pseudocode)

```text
in transaction:
    if id exists:
        require same_binding and done and still_active
        return saved_result
    require no_open_attempt(room)
    insert_open_attempt()
for each billable dispatch:
    hold = ceil(input_bound * highest_input_rate + output_bound * output_rate)
    in transaction:
        spent(period) = sum(paid if paid != null else held) in lane and period
        require spent(day)+hold <= daily and spent(month)+hold <= monthly
        insert_billing_row(held=hold, paid=null)
    reply = dispatch_outside_transaction()
    require valid_usage and 0 <= actual_cost <= hold
    settle_once_where_paid_is_null(actual_cost, usage)
in transaction:
    require all_settled and latest_versions_match
    save_turn_image_checkpoint_and_transfer_changes()
    set_attempt_done_with_result()
on failure: mark_open_attempt(unknown if any_unsettled else stopped)
```
## Giving chat priority

At chat start create a unique activity marker and change a generation ID. On exit remove only that marker. The worker reads the generation only when no marker or open attempt exists. Treat unreadable state as busy. Use a separate transaction and uniqueness constraints for one running background lease per installation, one slot per owner and job, and one shared opportunity window for related jobs.

Every second, renew to 90 seconds from now only while authorized, unexpired and on the same generation. Even a chat that starts and finishes between checks changes the generation and should interrupt background work. A dispatched call can still cost money. Expired, unverified leases block new background work. Uncertain outcomes block retries of that job. Chat never waits for the worker's network request.

## After a disconnect

Keep the request ID. Send this body to `POST /receipt` using the same account and room. This lookup makes no model request.

```json
{"room":"main","id":"client_turn_0001"}
```

| Status | Next step |
| --- | --- |
| `open` | Check whether the original process is still running. Do not send a second turn. |
| `done` | Read history or replay the identical request against the same configuration while the turn remains active. |
| `unknown` | Inspect unresolved holds and reconcile with the provider before further action. |
| `stopped` | Inspect the failure and any settled calls. Earlier tool rounds may already have been billed. |

The [store](../host/storage.mjs) binds an ID to the request and configuration. `id_conflict` means the binding changed. `obsolete` means a completed turn was replaced. `busy` indicates another open request in the room. Treat `check_receipt_before_retry` as an uncertain result. A new ID creates a separate attempt and may incur another charge.

## Costs and time limits

Each entry under `usage` includes `lane`, `held`, `paid` and available usage details. Unsettled holds count against the UTC budget even after restart. The host reserves each model request before dispatch. See [cost accounting](cache.md). A process can fail between the provider's acceptance and the local commit. Local deduplication cannot guarantee exactly-once billing at a remote provider.

The server allows 60 seconds to receive the HTTP request. The model adapter defaults to 120 seconds per request and the chat turn has a 300-second signal. These cover different intervals. Closing the client does not establish cancellation.

## Offline recovery

```sh
node bin/recover.mjs /absolute/config.mjs
```

Check the original ID before any retry. A failed or unknown request never automatically replays. With the API and all workers stopped, back up the directory and run `node bin/recover.mjs /absolute/config.mjs`. Inspect open attempts. Only after confirming no live process, add `--quarantine-offline` to close abandoned attempts and remove stale chat markers. This preserves unresolved holds. It does not reconcile provider invoices or clear uncertain worker leases. Inspect those separately before resuming. No distributed fencing is provided.

Keep [background checks](activity.md) on the same local storage as chat. The chat markers and coordinator leases give active chat priority. Test a backup restore in an isolated directory with provider processing disabled.

## Acceptance examples

- Use integer microdollars. USD per million tokens equals microdollars per token. Split input into ordinary, read, short write and long write tokens. Sum their respective costs plus output, then round up. Reasoning is already included in output. Use the UTC reservation day and month. Local admission cannot cap a provider's eventual invoice.
- With a daily limit of 100 and 60 settled, two rooms racing to hold 30 can obtain only one reservation. Settling it at 10 leaves 30. Retain confirmed charges even when the reply is unusable.
- Crash after dispatch but before settlement. The attempt can still be `open` on restart. Offline quarantine makes it `unknown` and preserves the hold. Reuse of the ID cannot dispatch again. If the answer committed but the connection dropped, an identical replay returns the saved result with zero new calls.
