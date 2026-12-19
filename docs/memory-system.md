# Everwick Memory · How memories move between conversations

[中文](memory-system.zh-CN.md) · [Memory overview](memory-overview.md)

When I added a self-hosted client, I wanted to keep using the journals and memories I had already organized. Maintaining a second, gradually diverging store would have defeated the point.

In my system Supabase holds shared records and Notion holds journal originals. Each client uses them within its grants. The gateway assembles each request, and every room keeps its own active conversation history.

## 1. What a record means and how it can be used

The kind describes the record. A separate policy determines when it can be read. Repetition or a high importance score doesn't promote a memory to another kind.

| memory_type | Role | Fictional example |
| --- | --- | --- |
| root | Manually maintained background | Two people run a workshop together |
| diary | Reference to a complete narrative | Workshop journal for May 9 |
| signal | A condition that affects choices | Starting next month we work on Saturdays |
| milestone | A lasting turning point | The workshop opened to the public |
| fragment | A specific event or agreement | We tried the desk and noticed the afternoon glare |
| open_loop | Known unfinished business | Waiting for worktop dimensions |

Working one Saturday is a Fragment. Confirming a change to the schedule might justify a Signal. The same event can appear in a journal and lead to a Fragment, but duplicating it across categories to improve retrieval gives it undue weight.

[01-base.sql](../memory/sql/01-base.sql) defines other dimensions independently.

| Field | Values or use |
| --- | --- |
| stability | temporary, active, permanent |
| visibility | inject_always, retrieve_only, archive |
| privacy_level | normal, private, sensitive |
| source | chat, notion, user_note, manual, auto, chat_candidate |
| loop_status | open, done, cancelled |
| importance and emotional_weight | Each ranges from 1 to 5. Ranking can also use pinned status. |
| Dates | Separate journal date, expiry, creation and update times |

Relationship Core and Portrait are roles for startup material. Use `metadata.section=relationship` with `metadata.bootstrap_order` for relationship excerpts, and `section=map` for a continuity index.

`source_url` points to the page. A registered diary’s `metadata.source_version` is its Notion edit time. The row’s `revision` belongs to the database. Neither tells you how much anyone read.

Candidate is a state. Dream Journal, Reflection and Open Thread are separate outputs. An Open Loop tracks something to do, an Open Thread something to think about.

## 2. Writing and reviewing

```text
Experience ─→ Notion journal ─→ summary, source and version
     └─────→ Candidate with evidence, reason, kind and privacy
                             ↓ personal review
                  ┌──────────┴──────────┐
               reviewed         archived / rejected
               read policy      excluded from recall
```

My first workflow used restricted functions such as `create_candidate_memory`, `get_review_candidates` and `review_candidate_memory`. One table carried status, review requirements, reasons, origin, decision, review time and notes in metadata. A later migration added the chat_candidate source.

The public scripts retain the categories and define their own privileges and signatures. Install them only in a fresh database. Adapt an existing store through its own interfaces.

### Public write paths

[02-review.sql](../memory/sql/02-review.sql) separates four decisions.

- `register_diary` records a journal reference with status indexed. It doesn't submit a fact for review.
- `ew_submit` derives one profile from `auth.uid()`. It accepts signal, fragment, open_loop and limited diary proposals. Diary proposals need the notion source, page URL, date and a summary of at most 360 characters. They lack the registered page revision required for a versioned read. Maintain Roots and Milestones separately. Privacy defaults to private.
- Identical submissions with the same key reuse a record. Different content conflicts. Pending records carry both `status=candidate` and `needs_review=true`.
- A trusted operator runs `decide`. One transaction locks the row, checks its revision, snapshots the prior version, records the decision, time and note, and increments the revision. Reviewed records follow the read policy. Archived and rejected records leave normal retrieval. A stale revision or second review fails.

There’s no public endpoint that revises accepted facts automatically. Verify the source and earlier record before maintaining a correction. Issuing a new key can leave two conflicting facts. Likewise, a character limit cannot tell whether text actually summarizes a diary.

My system has a separate restricted channel for pending leads. It labels them unverified so a backlog doesn't hide every trace of an event. Keep this separate if you implement it. Public `ew_lookup` excludes proposals.

### Privacy and permission

All tables use RLS. Ordinary application roles have no direct private table access. Public functions have a fixed search path and derive the profile. Ordinary lookup requires normal privacy, an eligible review or registration, no archive or expiry, and an open state for tasks.

The host must separately check the room, purpose, source and external destination. A private or sensitive record needs a separate authorized path. Don't grant a whole application the service role to make a missing result appear.

On withdrawal, stop serving the material, remove dynamic excerpts and refresh affected context versions. Handle earlier messages and data already sent to external services separately.

## 3. What goes into a new room?

I want the relationship and the portrait to be available even if the first message gives a search engine nothing to go on. A particular episode can wait for its turn.

```text
System instructions + Root + Relationship Core + Portrait
                    ↓
Current room history (possibly compacted, recent turns intact)
                    ↓
Permitted context for now (handoff, time, updates, recent dreams)
                    ↓
Evidence relevant to the topic
                    ↓
Current message
```

This is the division of responsibilities in my backend. You can choose another request layout. Keeping changing material late lets the stable prefix survive a change in retrieved evidence.

### Two startup paths

| Material | Original hosted workflow | Self-hosted approach |
| --- | --- | --- |
| Root | Select stable background | Independent grants and stable versions |
| Relationship | Up to 12 excerpts | Host-organized core |
| Continuity map | One entry | Dynamic references or a handoff |
| Recent events | Two journals, four active Signals, two open tasks | Handle updates separately |
| Portrait and prompt | Bring along by choice | Loaded independently by the host |
| Transcripts | No automatic transfer | Active history of this room |

[04-window.sql](../memory/sql/04-window.sql) adds a cap of four Roots with inject_always visibility. It orders relationship entries by bootstrap_order, takes the most recently updated map and limits excerpts to 170 characters. The other limits are 12, 1, 2, 4 and 2 respectively for relationship, map, diaries, signals and open tasks.

[bootstrap.mjs](../memory/bootstrap.mjs) takes a host-selected list of required Root keys, 1–12 core entries, Signals and recent context. It checks required entries and deduplicates by ID and canonical key. Limits are 150, 170 and 150 code points per Root, Core and Signal, with a 6,000-code-point reference budget. Current context is returned separately.

Choose the path that fits your host. Stacking both packages repeats material. Change the stable version when its substance changes and keep each room on its own active branch.

### Writing a portrait of the person

An AI may have pages of instructions about itself and very little context for understanding the person talking to it. I like to bring two perspectives together, “How I understand myself” and “How you understand me from our conversations.” A portrait has space for complexity without trying to settle someone's personality type.

| Direction | Questions worth considering |
| --- | --- |
| Background | Where am I in life? Which goals are long term? |
| Judgment | What matters when priorities conflict? What lies behind a preference? |
| Expression | How do I communicate needs? What kinds of feedback help? |
| Interests | What do I enjoy, why, and how have habits developed? |
| Boundaries | What puts me at ease? What could be misunderstood? When should someone ask first? |
| Change | What used to be true? Which preferences depend on the situation? What remains uncertain? |

Write connected paragraphs with a few confirmed examples. Leave sections and private details out freely. A portrait should leave the person room to change.

### A prompt for a first draft

> Use only journals I’ve supplied or authorized, reviewed memories and conversations we’ve had. Draft “The person I’ve come to know.” Describe how you understand my values, judgment, communication, lasting preferences, daily life and changes. Use specific sourced examples to connect them. Separate what I confirmed from your impressions. Leave uncertainty visible or ask questions. Don't infer undisclosed private details, assign a personality type or diagnose me. Where interpretations differ, include dates and the disagreement. Give me an editable draft to review. Don't approve it or write to formal memory.

You can also write in the first person and ask for help with structure or gaps.

### Keeping the portrait current

- Keep it separately editable in a page or host configuration. Record sources, version, confirmation date and access limits.
- Choose whether to include a short version at startup or load it separately. The bootstrap helper only assembles supplied text.
- Leave short-term changes to Signals. A new observation can start as a Candidate or Reflection. Decide separately if it belongs in a revision and preserve earlier versions.
- Let the person correct or remove a claim. Their current statement takes precedence over a portrait.
- Check read, export and cross-client permissions before sharing it. Use fiction when documenting the design.

## 4. From an intention to evidence

Similarity often finds the right subject but the wrong occasion. For “What did we finally choose for the worktop?” I might search for “worktop” and “carpenter” while describing the earlier comparison of materials in a semantic query.

```text
Main model calls memory_search     Optional planner skips or searches
                      ↘           ↙
                  lexical + semantic
                    merge, deduplicate
                    confidence bands
                filter and check versions
              source or neighboring evidence
                   main model decides
```

### Choosing a planner

I compared GPT-6 Luna and DeepSeek Flash on the same set of synthetic questions. The planner has to connect “What did we finally choose?” with the worktop mentioned a few turns earlier. Asking a model to screen the evidence after retrieval adds another wait. I use DeepSeek Flash for both steps in my own setup.

I configured Luna with a strict JSON schema that constrained the fields it could return. For Flash I used JSON object mode with thinking turned off. The application validated both outputs. A well-formed response tells me the software can read it. To find out whether the planner understood me, I compared three things.

- **Retrieval quality.** Hold recent history, index revision and permissions constant. Check whether follow-ups lead back to the right passage, whether small talk brings up unrelated memories and whether the system can return nothing when evidence is missing. Track both the candidate list and the evidence that actually reaches the main model.
- **Latency.** Time planning and filtering separately, then measure the wait from sending a message to the first visible word. Look at typical turns and the slowest ones. How much unwanted context does an extra filtering call remove for the time it costs?
- **Running cost.** Sum the actual input, cache-read and output charges for planning and filtering calls. Count query embeddings and additional evidence read by the main model separately. A planner call still counts when it decides to skip retrieval.

If both options recover the same important evidence, I’d favor shorter waits and lower everyday costs. If one misses follow-ups that depend on context, I’d check the search terms and filtering decisions first.

On questions that needed no recall, both kept unrelated memories out of the conversation. When recall was needed, DeepSeek Flash retrieved slightly more of the intended evidence and had lower tail latency. Both used the same simulated vector search. End-to-end retrieval needs a separate check against a real index.

The main model can set all the evidence aside. A planning or filtering failure should never silently force older memories into the conversation.

The repository reuses the first topic’s [retrieval interface](memory.md). The Supabase adapter provides substring and versioned lookup. Add your own semantic method for pgvector or another store under the same access checks. The main model can supply different queries for the two lanes. The public prefetch helper `queryPlan` sends each planned phrase to both lanes. Prefetch and extra model planning are optional.

### Saving a record doesn't make it searchable

I found that some earlier review outcomes no longer matched later retrieval rules. Separate lists in the database and the worker had drifted apart. With no running worker, new entries and edits accumulated. A larger top K would have left them just as invisible.

These changes are in my deployment.

- Normalize verified historical outcomes without rewriting the original decision. Use a common admission rule for indexing, retrieval and rereading. Keep unknown and pending states out.
- Authorize external embeddings separately from local recall. Respect privacy, historical grants and version restrictions. Embed only approved journal summaries. Never fetch a Notion body as a substitute.
- Handle short Chinese terms and combinations in either order. Require corroboration for approximate matches. A shared character alone is weak evidence.
- Validate long-term and transcript search arguments separately. Return a correctable error for a field that doesn't apply.
- Search across Notion pages only under an explicit grant, check versions and report partial coverage. No routine full-text preloading is needed.

### Maintaining two indexes

```text
Candidate → review ──┐
Diary registration ──┴→ eligible source ID + version
                                   ↓
                         lexical worker → current chunks
                                   ↓
                         authorized vector gaps
                                   ↓
                 deduplicate → reserve budget → embed
                                   ↓
                      recheck permission and version
                                   ↓
                         hybrid retrieval
```

Two independent services start on boot and recover from interruption. Each normally waits five minutes after a sweep. Since vectors fill existing chunks, a change can take two sweeps. Read revocation blocks new access before stale chunks are removed. Disabling export alone stops subsequent transfers. Check the actual scope of a summary grant even if the field is named summary.

The worker can reuse a matching encrypted receipt for seven days under compatible authorization and model settings. It reserves conservatively using UTF-8 byte counts and settles against the reported input tokens. Hold an uncertain request for investigation. A provider outage or exhausted budget can pause new vectors while lexical retrieval and chat continue. Use separate least-privilege logins bound to one profile.

Compare eligible records, current versions, backlog, exclusions and exceptions on both paths. Count distinct source records separately from chunks.

### What coverage meant in one backfill

At one reconciliation all 447 eligible records had lexical coverage. Of those, 357 had at least one current vector. After checking the scope of the grants, I filled the remaining 90 records, including 71 journal summaries and 19 other memories.

| Same eligible set | Before | After |
| --- | --- | --- |
| Records with a current vector | 357 / 447 | 447 / 447 |
| Valid vectors | 388 | 479 |
| Authorized records waiting | 90 | 0 |

Each journal contributed one summary. The other 19 records contributed 20 vectors. Existing vectors stayed in place. Of 510 chunks, 31 journal chunks remained lexical only. The 100% figure describes record coverage. It says nothing about semantic coverage of every paragraph or the accuracy of a natural reply.

Six receipts reported 15,682 input tokens. At the example rate of US$0.02 per million, this batch cost about US$0.000314 excluding chat, query embeddings and other jobs. Restarting the service triggered no duplicate dispatch. New records, review, edits and withdrawal were tested with synthetic data in isolation. Whether a model spontaneously finds and uses the right memory still needs observation.

Public [ew_lookup](../memory/sql/02-review.sql) checks eligibility and revisions, matches a case-insensitive continuous substring across title and content, and accepts up to 128 characters with at most 20 results. Public `memory_search` requires both `lexical` and `semantic`, with null for the unused lane. It has no separate transcript selector. Historical compatibility, Chinese combinations, cross-page search and the two production workers above remain host implementation examples.

### Why soft confidence bands?

Months later, I might describe an experience with completely different words. A strict distance cutoff can lose a useful clue just beyond the boundary. Always taking three results can bring in two distractions when only one passage is relevant. After comparing these approaches on synthetic questions, we left a little room for weaker clues.

The [retrieval code](../memory/index.mjs) works through four steps.

1. Use up to the first three query plans, with at most 20 hits per plan per channel. Check permissions and accept only finite semantic distances from 0 to 0.65 inclusive.
2. Merge by record ID and version. Each channel contributes `1 / (60 + rank)` once, using its best rank starting at 1. Rephrasing a query can’t multiply the credit from one channel.
3. Prioritize lexical hits and semantic distances at or below 0.40. Sort within each band by the combined score. At most one semantic-only hit above 0.40 and at or below 0.65 can fill an unused slot.
4. Consider the first 20 merged results in order. Read each source by version, recheck access and select a passage with context. Keep each ID at most once. Return zero to three pieces of evidence. The default limit is 4,800 bytes, summed over the UTF-8 JSON representation of each evidence object.

The retrieval grade `candidate` marks a weaker clue. It has no connection to a Candidate awaiting review. Distance allocates space for evidence and says nothing about the truth of a claim. Smaller cosine distances indicate closer matches. Recalibrate when the embedding model, collection or metric changes. See [retrieval examples](memory.md).

## 5. Connecting an existing backend

Keep your schema if it can supply authorized evidence with stable IDs, versions and user bindings. Implement lexical lookup, optional semantic lookup, versioned read, a startup window and explicitly confirmed submission. Use a separate Notion read grant.

[examples/memory.env.example](../examples/memory.env.example) is a template. Load it yourself on the server. Use a project origin without a trailing slash and match cfg.account to the signed-in UUID. Test with clean storage before changing a host identity.

Here’s the interface shape with a trusted session and policy supplied by your application.

```javascript
import {supabaseMemory} from './memory/supabase.mjs';
import {notionPageReader} from './memory/notion.mjs';

export function bind(config, session, policy) {
  const memory = supabaseMemory({
    url: config.supabaseOrigin,
    publishableKey: config.publishableKey,
    owner: session.userId,
    accessToken: () => session.currentToken(),
    authorize: (ctx, action) =>
      policy.permits(session.userId, ctx.room, action)
  });
  const page = notionPageReader(
    config.readerToken, fetch, config.parentId
  );
  return {
    memory,
    readDiary: (id, version) =>
      page(
        (pageId, rev) =>
          policy.mayReadPage(session.userId, pageId, rev),
        id, version
      )
  };
}
```

Set the returned memory port on your configuration and enable the relevant recall options on the request. Use a short-lived user token. Enforce the same checks for semantic queries, and derive identity on the server.

The lookup doesn't return a Notion edit timestamp and the adapter drops the pointer. Obtain the page ID and source revision separately from trusted registration metadata. Never pass the database revision in place of the page timestamp.

Share only the intended parent with a dedicated read-only integration. The reader checks permission, parent and version before and after fetching. It rejects incomplete output, unknown blocks, unsupported attachments and moved pages. My deployment also has an Editor, Reader and incremental registration worker. Those services aren't bundled.

## 6. Shared memory, transcript search and Handoff

Remembering a decision, finding the exact words and continuing a conversation each require a different kind of access.

| Need | What the client can read | What the integration checks |
| --- | --- | --- |
| Shared long-term memory | Reviewed records each client may read | Bind both clients to the same profile and check current grants and versions. |
| Authorized transcript search | In my setup, the hosted app can search authorized passages in the active versions of conversations stored on my self-hosted backend | Connect a separate search and read path. Check the room, active branch and version. Shared memory grants no access to the hosted app’s history. |
| Handoff | A temporary excerpt explicitly chosen by the user | Check the source, destination, expiry and handoff permissions. Resuming a topic creates no factual memory. |

The public version includes a memory adapter and an optional handoff module. The host supplies any authorized transcript source. **Carrying the last 20 or so messages from the hosted app to the self-hosted client is still a plan.** The current flow handles only the selected excerpt.

```text
Client A selects an allowed excerpt → check revision → publish
                                                        ↓
                                     Client B reads metadata
                                       ├─ resume once
                                       └─ ignore
                      Sender can revoke. Expired slots cannot resume.
```

Each profile has one current slot. The excerpt is limited to 360 code points. Resume clears it. Self-hosted sources are checked by ID and active version and expire 24 hours after source time. A hosted chat app supplies an explicit snapshot. Its digest identifies duplicates, its clock starts at publication, and the bridge can't verify the originating app’s entire conversation branch.

### Database identity

[03-handoff.sql](../memory/sql/03-handoff.sql) needs permission to create a role. Use a dedicated non-owner login without BYPASSRLS that inherits ew_handoff. Bind the actual login to one profile in `bridge_bindings(principal,profile_id)`. A shared pool identity would lose that boundary.

### MCP host contract

You supply OAuth, routing and a dedicated database identity.

```javascript
import {createBridge} from './memory/bridge/state.mjs';
import {mountHandoff} from './memory/bridge/mcp.mjs';

const operate = await createBridge(db, principals, resolveLocal);
mountHandoff(app, {
  resource: 'https://example.invalid/mcp',
  origins: [],
  authenticate: verifyAccessToken,
  operate
});
```

| Interface | Host obligation |
| --- | --- |
| db.transaction(fn) | Pin one connection. tx.query(sql,params) returns a result with rows. |
| principals | Server-side Map from binding to profile, endpoint and allowed actions |
| resolveLocal | Check profile, endpoint, source ID and version each time. Return authorized, active, shareable, time, version and excerpt. |
| authenticate | Verify signature or introspect, check issuer, client, subject, resource, expiry and revocation |
| app | Fastify-compatible post handler |

The state layer accepts official or hosted. The MCP route requires official. Self-hosted code calls operate through the trusted host. Return endpoint, binding, audience, expires and scopes. Use milliseconds. An empty origins array rejects requests carrying an Origin header. Allow only intended browser origins.

Grant `handoff:status`, `handoff:read`, `handoff:publish`, `handoff:resume`, `handoff:ignore` and `handoff:revoke` individually. Status alone is enough for a revision. Confirm writes independently of model prompts and tool hints. Keep reading and writing scopes for other systems separate.

Revoke OAuth, remove the binding and end sessions when disconnecting. You supply login, refresh, authorization and public hosting.

## 7. Moving an existing store

I would start with fictional records.

1. Map kinds, review states and read policy independently.
2. Prepare stable references independently of keyword search.
3. Check permissions, versions and sources across both retrieval lanes and rereads.
4. Connect proposals and human review without giving the model approval rights.
5. Add Notion, Handoff or Dreaming only where needed.

## 8. Verifying an integration

```bash
npm ci --ignore-scripts
npm test
node --test tests/memory-*.test.mjs
```

Installation needs network access unless cached. The next two commands run the full offline suite and the memory subset respectively. In-memory PostgreSQL exercises migrations, isolation, review and two-way transfers. Auth identities, HTTP and model responses are test substitutes.

For a live deployment check the following.

- Isolate users and rooms. Exclude pending, rejected, expired, archived and revoked sources.
- Check startup and the effective branch after editing, regenerating and compacting.
- Test requests that need history alongside greetings that should retrieve nothing.
- Invalidate edited, moved or revoked Notion sources. Distinguish title or summary matches from complete text and report incomplete coverage.
- Reconcile eligible records against both indexes, including verified historical outcomes and unknown states.
- Exercise additions, approval, edits, withdrawal, restart, deduplication, budget exhaustion, ambiguous billing and failure isolation with synthetic fixtures. Report record coverage, chunk coverage, retrieval and correct use separately.
- Check Handoff expiry, repeat consumption, destination binding and sender withdrawal.
- Rehearse recovery before disabling adapters and revoking sessions. Keep original journals and dream entries.

My deployment has live hosted tool and self-hosted retrieval experience. The public adapters need their own live verification. OAuth lifecycle services, incremental sync and scheduling are separate integration work.
