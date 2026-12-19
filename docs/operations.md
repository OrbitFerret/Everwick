# Operations and module index

[Everwick](../README.md) · [中文](operations.zh-CN.md)

- [Checkpoints and cost accounting](cache.md)
- [Thresholds and recovery](compaction.md)
- [Uploads and original image retrieval](images.md)
- [Hosted chat guide](hosted.md) · [Memory model and MCP](memory-system.md) · [Dreaming](dreaming.md)
- [Memory adapters and retrieval settings](memory.md)
- [Rooms and handoffs](continuity.md)
- [Worker policy and delivery](activity.md)
- [Receipts, budgets and recovery](reliability.md)

## Design and data flow

```text
Local client → authenticate and scope → register request → freeze settings
                                                          ↓
                 Active history + optional handoff and recall → compact → mark cache
                                                          ↓
                        Reserve → model adapter → settle → tool continuation ─┐
                           ↑                       └─ answer → commit       │
                           └────────────────────────────────────────────────┘
Separate worker tick → lease and separate ledger → optional local inbox
```

A single-owner service can use any language and transactional store. Start with authentication, persistence, request assembly and a model adapter. Retrieval, handoffs, images, compaction, explicit caching and background work can each be disabled. Keep worker records separate from conversation history. The host or client supplies account and request IDs. A model cannot select the account it accesses.

- Map the token to an owner and allowed rooms. Register the client ID and request fingerprint. Replay only an active completed result for the same binding.
- Storage must provide ordered active pairs, atomic holds and settlement, current authorization and an answer commit. Keep network I/O outside database write transactions.
- The adapter accepts `{model, instructions, input, tools, tool_choice, reasoning, max_output_tokens}` and returns `{status, output, usage}`. Keep history in the host and disable provider storage, automatic truncation and parallel tools. Treat generated content, retrieval results and transferred text as untrusted data.

### Core algorithm (pseudocode)

```text
authenticate_and_authorize(room)
claim_id_or_return_existing_result()
history = active_pairs_excluding_replacement()
dynamic = resolve_requested_handoff_and_optional_prefetch()
window = valid_compaction_or_original(history)
input = bootstrap + anchor + window + current_message(dynamic, question, photo)
apply_cache_policy_once_to_completed_prefix()
usedOutput = 0
for step in 1..maxCalls:
    last = step == maxCalls or photo_already_read
    cap = min(output, totalOutput - usedOutput)
    require cap > 0 and input_bound + cap <= contextLimit and bytes <= wireLimit
    verify_grants_and_versions()
    reserve_then_call(tool_choice = "none" if last or no_tools else "auto")
    settle_verified_usage_and_add_output_including_reasoning()
    require completed and still_authorized
    if no_tool_call: require nonempty_answer_then_commit_and_return()
    require not last and exactly_one_allowed_call_and_fresh_call_id()
    input += provider_output + tool_result_with_matching_call_id
    recompute_input_and_wire_bounds()
on error: retain_unresolved_holds_and_expose_receipt()
```

Use a `developer` bootstrap and a `user` anchor, followed by optional compaction items and the remaining pairs. End with one user message. Use the question alone or serialize `{context, question}` as text when dynamic material exists. Attach the current image to that same message. Keep the full previous output and append `{type:"function_call_output", call_id, output}` for a tool result. Recompute the input bound with a 1,024-token margin and check wire bytes separately on every send. The default `maxCalls=4` includes answer continuations, with 2,048 output tokens per call and 8,192 in total.

## Local setup

Use a supported Node 24 runtime, npm and local storage with SQLite locking. Install the locked dependencies with `npm ci --ignore-scripts`. Keep the data directory, configuration, keys and backups outside the source tree. Never expose this API directly to the internet. A bearer token grants access to every enabled room. Rooms provide context separation within the account.

Follow the [quick start](../README.md) once. The shell commands generate new values on every run. Save both before leaving the shell. For later starts, load those values and pass the absolute path to a trusted configuration module. It runs as code. See [the example](../examples/config.mjs).

Provision a persistent 32-byte hex key and a separate random API token of at least 32 characters. Store them in your secret manager before closing this session. Do not regenerate them during upgrades. The profile and key bind a data directory to one account. The key also derives separate checkpoint and outbox keys. Protect the local database including WAL files. Back up the stopped data directory and keep key recovery separate. Test a restore with the same key, account and disabled provider.

The example uses the current user's `.everwick` directory. Run the following in a shell with the same token in its environment. The client works with Bash and PowerShell 7.

```sh
node --input-type=module -e 'const r=await fetch("http://127.0.0.1:8787/health",{headers:{Authorization:"Bearer "+process.env.EVERWICK_TOKEN}});console.log(r.status,await r.text())'
```

A clean start returns HTTP 200 and `{"enabled":false}`. An invalid token returns 403. The service rejects browser Origin headers. Run `npm run worker -- "$PWD/examples/config.mjs"` for one disabled check. The worker has no built-in timer.

## Enabling a real provider

Copy the configuration to a trusted absolute path. Set `EVERWICK_BASE` to the API root including its version path, with no query or credentials. HTTPS is required except for the literal address `127.0.0.1`. Set `EVERWICK_SECRET` if needed. Set an actual model ID in `EVERWICK_MODEL` and an effort value accepted by that model in `EVERWICK_EFFORT`. The adapter sends non-streaming Responses requests with tools, encrypted reasoning continuation, default service tier, storage off and truncation disabled. Unsupported options fail. There is no automatic retry or provider switch.

`EVERWICK_RATES` is a JSON object with numeric `input`, `read`, `short`, `long` and `output` prices in USD per million tokens. Use the contract for your route. If the route only bills standard input and reads, set both write prices to its input rate. `EVERWICK_DAY` and `EVERWICK_MONTH` are integer microdollars in UTC periods. One dollar is 1,000,000 microdollars. Both must be positive, with the daily limit no higher than the monthly one. Set `EVERWICK_CHAT=yes` and `EVERWICK_PROCESS=yes` only once you intend to send data. Processing may incur charges. Avoid inherited environment settings during tests.

The host reserves estimated input at the highest configured rate plus maximum output. Each receipt charges uncached input, cached reads, short and long writes and output separately. Reasoning tokens are a subset of output. Count endpoints are assumed free. Provider overhead can exceed estimates. Set an independent spending limit with your provider. Custom planner, vector and search adapters are responsible for their own charges.

## Chat limits

These are the host defaults. In order, they limit context tokens, wire bytes, answer requests including continuations, output per request and output across those requests. Planning and compression have separate budgets.

```js
{
  contextLimit: 128000, wireLimit: 64 * 1024 * 1024,
  maxCalls: 4, output: 2048, totalOutput: 8192
}
```

## Local API

Use `Authorization: Bearer <local token>` on every request and `Content-Type: application/json` for POST. The example port is 8787. All POST requests require a configured `room`. The example has `main` and `study`. For a local read without model processing, request history and print only the status.

```sh
node --input-type=module -e 'const r=await fetch("http://127.0.0.1:8787/history",{method:"POST",headers:{Authorization:"Bearer "+process.env.EVERWICK_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({room:"main"})});console.log(r.status)'
```

The following body is for `POST /chat` once processing is enabled. Limit `question` to 32,000 UTF-8 bytes.

```json
{"room":"main","id":"client_turn_0001","question":"What remains open from the last discussion?"}
```

| Endpoint | Contract |
| --- | --- |
| `POST /chat` | Use a unique 12–96 character ID containing letters, digits, underscores or hyphens. The reply carries `answer`, `calls` for answer rounds and `usage` including auxiliary lanes. Replaying the same body and configuration returns a completed result if still current. A changed request needs a new ID. |
| `POST /receipt` | Supply `id`. Returns attempt status and per-call held and paid amounts in microdollars. `paid: null` means unresolved. |
| `POST /history` | Active room history, inbox and incoming transfer metadata. `available` checks expiry and the original version. |
| `POST /handoff` | Requires `handoff: true` in configuration. Set target `room`, `origin`, source `id`, `action` and `expected`. First publish uses null, subsequent changes use the current revision. Actions are `publish`, `ignore`, `revoke`. |

For an edit or regeneration, submit a new ID and set `replace` to the latest active turn's ID. Supply the full replacement question and any image again. Earlier versions stay archived. Consult [recovery](reliability.md) before retrying an uncertain request.

## Acceptance examples

- With processing off, health still works, chat reports `disabled` and there are zero model calls. Invalid credentials, host header or a browser Origin return 403. Expected business errors generally return 409 and unclassified gateway errors return 502. Look up the original ID when uncertain.
- After one tool call the second request preserves all provider output items, including encrypted reasoning. Append the result with its matching `call_id` without fabricating a user message. Limit arguments to 4,096 bytes and call IDs to 128 characters. Reject duplicate IDs or calls requested on the final step.
- Four answer requests using 2,048 output tokens each consume exactly 8,192 in aggregate. Planning and native compaction may make separate requests. Meter each independently and never retry a failure automatically.
