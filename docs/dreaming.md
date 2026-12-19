# Dreaming · Beyond a summary of today

[中文](dreaming.zh-CN.md) · [Memory overview](memory-overview.md)

Some experiences come up all the time. Others appear once and then sit quietly in a journal for months. Most retrieval starts with a question in the present. I wanted to give older material another chance to be read.

Dreaming is an authorized reading session outside ordinary chat. A session can look at a recent change, turn to an older entry, follow up on an unfinished idea, revise an interpretation or end quietly.

It doesn't give a model permanent internal memory. A host starts a run, calls an external model, controls access and explicitly saves what comes out of it.

### Where the idea came from

OpenAI’s June 4, 2026 article [Dreaming: Better memory for a more helpful ChatGPT](https://openai.com/index/chatgpt-memory-dreaming/) described organizing and synthesizing memory outside a live conversation.

I took that idea into a system with an existing memory store and several clients. The two stages, rotating history, reading progress, evolving interpretations, open questions, separate permissions and review process are Everwick’s design. The article doesn't establish that ChatGPT uses any of these particular structures.

## 1. Light and deep sessions

| | Light | Deep |
| --- | --- | --- |
| Starting point | Recent changes | Permitted history, including earlier dreams and open questions |
| Does anything need to be new? | Yes. A run can skip before calling a model. | No |
| Range | A bounded interval and a few starting points | Rotating months, dates and keyword browsing |
| Exploration | A short look back | Several decisions about where to go next or when to stop |
| Possible results | Journal, proposals, reflections or just progress | Journal, revised interpretations, threads, proposals or just progress |

Our fictional workshop changed its plans this week. A light session might check what was decided and what remains open. A deep one could start with the first entry about fitting out the space and never touch this week’s events.

If nothing new comes to mind, stop. A question that still seems worth pursuing can wait for another day. Neither a journal nor a new fact is required.

## 2. Giving older material a turn

Showing only the ten newest entries makes it increasingly hard for older ones to resurface. A light dream looks for real changes. A deep one rotates through event months, considering both earlier offers and actual reading. The model chooses where to go within the grant.

```text
                 Permitted inventory
             ┌───────────┴────────────┐
         Light changes          Deep rotation
             └───────────┬────────────┘
                  Eligible material?
                no ↙            ↘ yes
              skip           Model decision ←────┐
                          ┌──────┴──────┐        │
                      browse/read      finish    │
                          └─────────────┼────────┘
                                        ↓
                              validate and save
```

Seeing an entry, reading a passage and finishing the text are three different events.

## 3. What can it read?

In my deployment Notion holds journal originals. Supabase provides structured memories, proposals and indexes. Earlier dream outputs can be sources too, with different evidentiary weight.

| Source | Role |
| --- | --- |
| Diary | Find an entry by its index and read the authorized version |
| Reviewed memory | Confirmed facts and events |
| Pending Candidate | A lead to check, never proof |
| Original | Permitted user or assistant conversation text |
| Root, Relationship, Milestones, Identity | Separately granted deep background |
| Dream Journal | An earlier account of exploration |
| Reflection or Open Thread | An interpretation or an open question |

Separate grants by source, privacy and stage. Reading and sending to a model are separate permissions even if the provider is always the same. A standing read grant does not authorize generation, delivery or changes to facts.

## 4. Starting with permission

The [entry point](../memory/dreaming/index.mjs) takes a trusted profile, unique run ID, stage (light or deep), current integer permission revision, upper time bound in milliseconds, scopes and a synchronous `alive()` that must return true. Supply `restore` to continue earlier progress.

`grants()` returns revision and entries. Each grant has profile, stage, scope, collection, kind, privacy, excluded, active, read and export. Light runs also require since. Match exactly one grant per profile, stage and scope. Both reading and export must be enabled. The inventory accepts normal and private explicitly. Sensitive is unsupported.

A one-run grant must expire at the host. Increment the revision atomically on any permission change. Recheck before reading, dispatch and final commit. Withdrawal stops future access. It cannot recall data already sent.

### Source adapter

[inventory.mjs](../memory/dreaming/inventory.mjs) calls `list(grant)` for metadata and `resolve(grant,id,version,body)` for a current record. Fetch original text only when body is true.

Return id, profile, collection, kind, privacy, active, version, changed and day, with summary and text as appropriate.

- Change versions with the body, labels or access scope.
- Require diary=true for journals from Notion, reviewed with needsReview=false for memory, and candidate with needsReview=true for leads.
- Original messages need a permitted user or assistant role. Keep identity, root, relationship and milestones as independently permitted deep background.
- Treat journal, reflection and open_thread as subjective.
- Enforce source access on the server for listing, opening and exporting. The model cannot grant itself permission.

## 5. Is there anything for a light dream?

Require `since < changed <= upper` and `historical=false`. Set the first boundary when access starts. Registering an old diary today shouldn't turn it into a new experience or mark it read.

Skip fully read versions unless explicitly deferred. A partial read can resume at the first gap. Order material by prior offer and change time, opening at most three non-leads initially. With nothing eligible beyond background and pending leads, the session returns before the first model call.

Historical backfills remain available to a separately authorized deep session.

## 6. Letting a deep dream choose a direction

The [timeline](../memory/dreaming/dream-history.mjs) offers up to six starting points. It first picks representatives from up to five event months, favoring those offered and read less recently. It gives the latest unseen change a chance and fills spare places in rotation order. No topic or link to recent events is required.

| Action | Bound |
| --- | --- |
| browse | Three per page. Match kind, date, previews already shown and windows already read. Empty queries can page through the wider catalog. |
| read | Up to 600 code points from a zero-based offset |
| read_diary | Deep only. Up to 3,200 code points for a whole diary. Longer entries return use_windows. |
| Repeat a query or window | Reuse the prior result. The action still counts. |
| ready=finish | End exploration and reserve the next request for the final decision |

Browsing doesn't search unread full text. A window limits what reaches the model. The source resolver may load an entire authorized document on the host.

Keep offers, observed reading ranges and the model’s disposition separate. Merge overlapping ranges that made it into context. A listed title doesn't count as a completed read.

- Continue a partial version at its first gap. Reset its progress when the version changes.
- Only material actually read during this run can support its citations. A prior checkpoint isn't evidence.
- Keep progress separate by profile and stage. Call `reopenProgress` with the previous run and key, then pass the result as restore.

This lets me tell “never offered” from “offered but unopened,” “read a passage” and “finished.”

## 7. What might remain?

### Dream Journal

Keep the original account in its own version with sources, available to either client under a reading grant. A journal can stand alone without a fact proposal. It is also fine to write nothing.

### Reflection

A disagreement that once seemed to be about appearances might look different after reading an earlier entry. The new explanation remains an interpretation.

Use extend, revise or rebut to link it to a Reflection actually read this time. Preserve the earlier text.

### Open Thread

A deep dream might start exploring why the project changed direction so often and run out of time. This question can stay open. An Open Loop, by comparison, is something the people involved still have to do.

Continue or resolve an earlier thread by referencing a window of that same kind read during this run. New items use new with a null parent. No session has to settle every question.

### Fact Candidate

Propose facts only from eligible material actually read this time. The [evidence check](../memory/dreaming/dream-evidence.mjs) checks references and coverage against source versions and windows. A model labels the semantic support and a person reviews it. A reflection may cite its inspiration or stand alone. Neither a previous dream nor an unreviewed suggestion proves a fact.

Passing proposals reach pending_review and still need separate submission. Keep insufficient drafts as needs_verification. Invalid subjective notes are withheld.

### Reading progress

Progress can be the only result. A withheld proposal shouldn't erase the passages already read.

```text
                End of exploration
                        ↓
                 Separate checks
   ┌────────────┬───────┴──────┬─────────────┐
 Journal    Reflection     Open Thread    Fact proposal
 archive    link or revise   revisit      submit for review
   └────── independent read grants ───┘       ↓
                                          human decision
             Save observed coverage separately
```

Keeping these paths separate also reduces the risk of turning an old inference into a seemingly well-supported fact through repetition.

## 8. Remembering a dream in everyday chat

My deployment distinguishes the first notice of a new entry, recent dream context and on-demand reading. A small authorized reference can keep a recent entry in view. Older dreams and reflections can wait until the current topic warrants them. A future dream can pick up an Open Thread.

I have live experience with manual generation and archive reads, and early feedback on recent context in chat. Natural use across rooms, model changes and revocation still need observation. A library, full chat integration, semantic Reflection index and long-running scheduler are outside this public module.

## 9. Requests, exploration and cost

Keep Dreaming separate from everyday chat and autonomous activity. The current `dream()` entry point selects light2 or deepHigh. These are application estimates, not current provider quotes.

| Per run | Light | Deep |
| --- | --- | --- |
| Model and effort | GPT-5.5 Low | GPT-5.5 High |
| Requests | 2 | 8 |
| Input per request | 8,000 | 24,000 |
| Exploration output per request | 1,200 | 4,000 |
| Final output reserve | 1,200 | 8,000 |
| Total output | 2,400 | 32,000 |
| Tool actions | 2 | 24 |
| Conservative estimate | US$0.152 | US$1.92 |

[Allowance calculation](../memory/dreaming/dream-reader.mjs) uses US$5 per million uncached input tokens, US$0.50 cached and US$30 output including reasoning. Reserve at the uncached rate. The in-run allowance remains conservative, while receipts account for reported cache use.

Allow up to four actions per batch. Reject a result that wouldn't fit in the next input. Six deep exploration requests using 4,000 output tokens each leave 8,000 for the final response. The eight-request ceiling doesn't promise eight calls. Stop when limits or receipts fail. Persist reservations before dispatch and capture each receipt in the host, since a failed run may return nothing. Never blindly retry uncertain spending.

In my own manual runs an empty light session could skip generation. A deep one could revisit distant material. Evidence checks also caught proposals that mixed interpretations into factual claims. I could keep the interpretation without accepting the claim.

## 10. Calling the module from a backend

This example assumes a trusted host that supplies grants, source functions, credentials and durable storage.

```javascript
import {dream} from './memory/dreaming/index.mjs';

export async function runOne(host, stage) {
  const input = await host.authorizedSnapshot(stage);
  const result = await dream(input, body => host.respond(body));
  if (!result) return 'skipped';

  const {run} = input;
  const key = await host.keyForRun(run);
  const envelopes = {
    progress: result.sealProgress({run,key}),
    draft: result.seal({run,key}),
    journal: result.sealJournal({run,key})
  };
  await host.commitOnce(
    run, input.revision, envelopes, result.receipts
  );
  return 'committed';
}
```

The host supplies `respond(body)`. [openAITransport](../memory/dreaming/transport.mjs) takes a key and fetch implementation and returns a function of url, body and options. Wrap it with a fixed destination and timeout. It permits only the official Responses endpoint, the specified model and store=false, with no automatic retry. Check price and export permission yourself. This flag alone doesn't guarantee zero retention.

The host owns daily and monthly budgets, persistent accounting, chat priority, cancellation and deadlines.

### Encrypted storage and commit

- Use an independent 32-byte key per run. Store keys separately. AES-GCM binds purpose, profile, stage and run.
- On opening a [sealed envelope](../memory/dreaming/dream-draft.mjs), check current reading and source permissions again. Supply a dependency check to `openJournal` and `reopenDraft`. The host must check access separately for `openNotes` and `reopenProgress`.
- In one commitOnce transaction recheck the grant revision and source versions, store encrypted progress, draft and receipts, deduplicate by run and settle spending.
- `sealJournal` returns null without an eligible journal. Keep withheld text in the encrypted draft. Archive eligible entries separately. Index notes by time and preserve sources, parent links and revisions.
- Keep subjective material and proposals out of confirmed facts. Catalog updates, scheduling, chat access and automatic delivery each need permission.

## 11. What has been tried

[Offline tests](../tests/memory-dream.test.mjs) use synthetic model responses to exercise month selection, window reuse, withdrawal, empty output and progress recovery. My own system has run both stages with real models and used a separate Reader to reopen an authorized entry in hosted chat. That experience does not establish unattended operation in this package.

Before connecting a live host, check ordinary and private grants, changed versions, withdrawal, zero-call skips, early exits and budget boundaries. Compare recorded windows to what actually entered context. Verify that withheld facts stay out of formal memory while reflections can survive. Exercise checkpoint decryption, interruption, unknown charges, restart, idempotency and encrypted backup recovery. Check permissions and stable prompt prefixes separately for any scheduler, library or chat integration.

Dreaming is optional. The basic [hosted journal and Candidate workflow](hosted.md) works without it.
