# A Dreaming session

[中文](dreaming.zh-CN.md) · [Memory design](memory-system.md) · [Offline tests](../tests/memory-dream.test.mjs)

Tali fitted a rudder today. A light pass might check for a change of plans. A deep pass could open a much older entry about Rin learning to sew sails. The first can skip retelling the day. The second can leave today out entirely. All examples use fictional people and dates.

```mermaid
flowchart TD
    G[Live read and export grants] --> L[Light delta]
    G --> D[Deep catalog]
    L --> A{Eligible material?}
    D --> A
    A -->|no| S[Skip before model]
    A -->|yes| B[Reserve final capacity]
    B --> C[Ask for next action]
    C -->|browse / read| V[Check version and input size]
    V --> B
    C -->|finish| E[Verify source coverage]
    E --> P[Reading checkpoint]
    E --> J[Journal or withheld draft]
    E --> N[Reflection / Open Thread]
    E --> Q[Candidate for human review]
```

## Reading within a grant

The [entry point](../memory/dreaming/index.mjs) takes a trusted profile, unique run, stage (light or deep), permission revision, upper cutoff in milliseconds, scopes, optional restore and synchronous alive check. `grants()` returns `{revision,entries}`. Each entry specifies profile, stage, scope, collection, kind, privacy, excluded, active, read and export. Private and ordinary sources require distinct grants. Light runs also need since. Single runs confer no future rights. Atomically increment the revision on any grant change and interrupt pending exports. Revocation cannot recall material already sent.

The [inventory adapter](../memory/dreaming/inventory.mjs) calls `list(grant)` for metadata and `resolve(grant,id,version,body)` for fresh access, reading the body only when requested. Return id, profile, collection, kind, privacy, active, version, changed, day and optional summary and text. Change versions for edits, reclassification or scope changes. A diary requires `diary=true`. Memory needs reviewed status and needsReview=false. Candidates must still await review. Original denotes authorized conversation text. Grant identity, root, relationship and milestones separately as deep background. Treat journal, reflection and open_thread as subjective. The host must enforce permissions on listings and each read. Use summaries to find diaries and fetch the exact Notion version on demand.

- Light requires `since < changed <= upper` and `historical=false`. Set a real first-grant boundary. Backfills cannot masquerade as new experiences. Skip fully read versions, continue at the first gap and retain explicit deferrals. Start with at most three non-leads. Empty or lead-only runs skip generation.
- Deep can run without changes. Rotate up to six starting points across event months, favoring periods offered and read less often. The catalog remains browsable by date or keyword. Track event and edit dates separately. Browse returns three entries per page and matches visible excerpts, dates and types. Read uses 600 code points per window. Read_diary covers up to 3,200 in one action. Reuse identical searches and windows while charging each action.
- Track offers, merged reading intervals and dispositions separately. Record only accepted windows. Only this run's reads can support citations. Neither a preview nor previous progress suffices. Changed versions start fresh. Restore stage-specific checkpoints with `reopenProgress` using the previous run and key.

## Limits and trade-offs

| Example policy | Requests | Input each | Exploration output | Final | Total output | Tools | Estimated cap |
|---|---:|---:|---:|---:|---:|---:|---:|
| GPT-5.5 Low light | 2 | 8000 | 1200 | 1200 | 2400 | 2 | $0.152 |
| GPT-5.5 High deep | 8 | 24000 | 4000 | 8000 | 32000 | 24 | $1.92 |

The [per-run model](../memory/dreaming/dream-reader.mjs) assumes $5/$0.50/$30 per million uncached input, cached input and output tokens. Check current provider prices independently. Reserve at uncached rates, then estimate receipts with cache detail. Output includes reasoning. Protect final capacity before exploring. Batch up to four actions and roll back results that cannot fit the next input. Six full 4,000-token steps leave exactly 8,000 for the final response. Eight calls are a ceiling. Deep runs can request an early final pass. Stop on invalid usage or uncertain transport. Reserve durably before dispatch and reconcile before retrying.

## Journals, facts and open questions

Code checks span coverage, provenance, versions and read windows. The model labels semantic support for human review. Facts need eligible evidence. Reflections may stand alone or cite inspiration without establishing facts. Withhold invalid drafts as needs_verification. Eligible proposals reach pending_review and require separate submission. A journal can stand alone. Reflections can extend, revise or rebut. Threads can continue or resolve. Require a previously read parent of the same kind. Preserve verified coverage even without output, after a withheld proposal or when a disposition is invalid.

```js
import {dream} from './memory/dreaming/index.mjs';

export async function runOne(host, stage) {
  const input = await host.authorizedSnapshot(stage);
  const result = await dream(input, host.respond);
  if (!result) return 'skipped';
  const {run} = input;
  const key = await host.keyForRun(run);
  const envelopes = {
    progress: result.sealProgress({run,key}),
    draft: result.seal({run,key}),
    journal: result.sealJournal({run,key})
  };
  await host.commitOnce(run, input.revision, envelopes, result.receipts);
  return 'committed';
}
```

This illustrates the host contract. Supply `respond(body)` explicitly. The optional [Responses transport](../memory/dreaming/transport.mjs) restricts destination, model and store=false and never retries automatically. Before real use verify pricing, independent daily and monthly limits, chat priority, timeouts and privacy. Keep each 32-byte run key separately. AES-GCM binds purpose, profile, stage and run. Recheck reading rights and dependencies when [opening artifacts](../memory/dreaming/dream-draft.mjs). commitOnce should atomically revalidate grants, store the encrypted checkpoint and original, deduplicate by run and settle charges. Withheld journals stay in the sealed draft. Eligible journals can be archived separately. Index notes by generation time, provenance and parent without writing facts.

## Evidence boundary

The original system ran manual sessions with authorized sources and journals. Recent notices and cross-session recall had limited trials. This extraction covers reading, budgets, the model loop, provenance and encryption. Offline fixtures verify historical navigation, window reuse, revocation, empty output and recovery using scripted provider responses. They cannot establish what a model will choose. Live models, production scheduling, accounting services, library UI, cross-client delivery and semantic reflection lookup remain unwired by default. Authorize indexing, scheduling and chat recall independently. Delivering a notice once gives no guarantee of future recall. Keep history queryable under separate permission.
