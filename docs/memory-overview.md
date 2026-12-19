# Everwick Memory · Keeping a conversation going across sessions

[中文](memory-overview.zh-CN.md) · [README](../README.md)

The memory system came before the chat server.

I used to chat entirely in a hosted app. Eventually I would need to start a new conversation. I had plenty of transcripts, but in the new window the model had little sense of which experiences still mattered, what we had left unfinished, or which arrangements had since changed.

I started keeping a journal in Notion and a shared set of memories in Supabase. When something seemed worth keeping, the model could propose it and I would review it. I brought a small amount of stable background into a new window and looked up the details when they came up. Later I took this approach to my own backend, added hybrid retrieval and handoffs between clients, and built a separate way of exploring the past called Dreaming.

**I wanted a conversation to stay coherent over time, even when the things we remembered about it changed.**

You can use the whole arrangement or borrow the parts that fit the tools you already have.

## Where it helps

| What happens in practice | One way to handle it |
| --- | --- |
| Every new window starts with introductions | Carry over a few confirmed references, recent journal entries and open questions. |
| Old plans and current preferences get mixed together | Give enduring background, recent changes, events and turning points different roles. |
| Going over a day of chat takes too long | Ask for a journal draft and separate proposals. You decide which to keep. |
| An existing backend retrieves a lot of unrelated text | Separate planning, retrieval, source checks and the model’s decision to use evidence. |
| You use both a hosted app and your own client | Share authorized memories and hand off one topic at a time. |
| Some experiences rarely come up again | Let a light dream revisit recent changes or a deep dream explore older material. Keep interpretations separate from facts. |

For the manual workflow, a hosted chat account, Notion and Supabase are enough. You can leave the Everwick server and model API out of it.

## 01 · How the pieces fit together

```text
        Hosted chat                 Your own client
              └──── authorized reads and writes ────┘
                              │
                   Shared memory system
       Notion journal ←──── summary, version and pointer
       New observations → Candidate → your review
                              ↓
                  Confirmed memories in Supabase
                    ├─ stable starting material
                    └─ evidence on demand
                              │ separate grants
                              ↓
                       Light or deep dream
                    ├─ Dream Journal
                    ├─ Reflection
                    ├─ Open Thread
                    └─ proposed fact → Candidate
```

Notion holds the full narrative. Supabase holds structured memories, journal references and review decisions. My backend keeps the original conversation events for its own rooms. Sharing a store doesn't automatically copy hosted chat transcripts across.

In my deployment the gateway assembles stable references, the room’s history and any evidence needed now. An optional query planner helps decide when and how to search. Dreaming runs independently with its own permissions.

## 02 · A journal entry and a memory do different jobs

Imagine two people fitting out a workshop. The journal can tell the story of moving the desk around and arguing over the rug. Several different things might be useful later.

- **Fragment** — When they tried the desk by the window, the afternoon sun hit the screen.
- **Signal** — This month’s budget is tight.
- **Open Loop** — The carpenter still needs to confirm the worktop dimensions.
- **Milestone** — Moving into the finished workshop changed how the two collaborators work together.

The journal has room for the hesitation and the feeling of the day. A short record can lead us back to that particular afternoon.

### Six kinds of memory

| Kind | What it keeps | Typical use |
| --- | --- | --- |
| Root | Stable identity and background | Carry a shared understanding forward |
| Diary | Date, summary and Notion reference | Return to a full account |
| Signal | A change or condition that still matters | Adjust to a new schedule, preference or situation |
| Milestone | A lasting turning point | Understand a relationship, life event or project |
| Fragment | An event, agreement or concrete detail | Revisit a specific experience |
| Open Loop | Known unfinished business | Follow up on a decision or commitment |

These are the original store’s six types. Stability, visibility, privacy, event dates and expiry are separate dimensions. Repeating a story doesn't turn it into an enduring preference.

Relationship Core and Portrait organize material for continuity. They sit above the six database types and take some editorial judgment.

## 03 · From a conversation to a lasting memory

I started with two independent routines.

**Journal.** Write a full account in Notion with the actual date, changes and context. Register a summary or pointer, version and source in Supabase. I can still keep a journal on a day when nothing calls for a new memory.

**Candidate.** Pick something that might change how we understand a future conversation. Include the evidence, kind, relevant time and reason. A proposal can suggest a correction to an older belief. It remains unconfirmed.

```text
Today’s conversation
  ├─ Journal → Notion page + index
  └─ Candidate → personal review
                    ├─ accepted → available under read policy
                    └─ archived or rejected → excluded from recall
```

I check for accuracy, age, duplication, lasting value and whether a regular chat should see it. The model can propose an interpretation. I decide what to accept.

Candidate is a review state. My deployment also has a restricted way to find pending leads, explicitly labeled as unverified. The public lookup returns eligible reviewed records and registered journal entries, keeping pending proposals out of ordinary results.

## 04 · Why I don’t use RAG for everything

Retrieval-augmented generation (RAG) gives a model a way to look up material for the question in front of it. Starting a new conversation takes a different kind of context.

I don't want a chance keyword to determine whether a new room knows the basic relationship or how we work together. On the other hand, the name of a restaurant we visited six months ago can wait.

| Material | When I bring it in |
| --- | --- |
| System prompt, Root, Relationship Core, Portrait | Stable background assembled by the host |
| Current room | Its own active history, with compaction when needed |
| Handoff, time, recent developments and permitted dream context | Selected for the current situation |
| Fragments, milestones and older journals | Look up the topic, check the source, then read as needed |

I first used short excerpts in the hosted app. My backend later loaded identity instructions, core material and a portrait separately. The public modules assemble selected excerpts. You supply your own instructions and portrait.

### Portrait · Keeping a sense of the whole person

Alongside the AI’s instructions, I recommend writing a portrait of yourself. You can leave out the usual list of age, occupation, hobbies and favorite colors.

A model can find a surprising number of shared experiences and still struggle to understand the person talking to it. A portrait can describe what matters to you, how you weigh a decision, why a preference took shape, and how you communicate. Leave room for change.

You might write “How I see myself” and ask an AI you talk to often to draft “The person I’ve come to know” from experiences you’ve confirmed. Read the two together. Their differences can help you notice connections that individual facts miss. Keep impressions labeled and leave private gaps alone.

One of our fictional collaborators “likes wood.” More useful is knowing they care more about how it feels and wears than how it looks in a photograph. When unsure, they want to try a real sample. That helps the next time you compare materials together.

Keep versions, choose the rooms that may see them, and leave passing changes and particular events to Signals, Fragments and journals. I don't rewrite the portrait every turn or give Dreaming permission to edit it. See the [writing guide and prompt](memory-system.md).

This also lets stable material share a request prefix while evidence and handoffs change independently. The background a conversation needs comes first.

## 05 · A little help finding the right memory

A greeting usually needs no history. “Did we ever settle on that plan?” can take a fair amount of context to interpret. The helper in my system is a query planner.

```text
          Current message + recent context
                    Query planner
           skip ↙                ↘ search
          chat            lexical + semantic
                                  ↓
                      merge and deduplicate
                        confidence bands
                   permission and version check
                                  ↓
                       main model decides
```

Words work well for names, dates and exact phrases. A semantic description can find the same experience even when the wording changes. The main model can also request a search on its own.

I tried GPT-6 Luna and DeepSeek Flash on the same set of synthetic questions. Could the planner work out which plan I meant by “that plan”? Could it leave the past alone when we were just chatting?

Both kept unrelated memories out of the cases that needed no recall. DeepSeek Flash found slightly more of the intended evidence and had shorter waits at the slow end of the comparison. Both used the same simulated vector search. I’d check again with the collection I planned to use.

I also had to weigh the time I spent waiting for a reply and the cost of running those checks day after day. I settled on DeepSeek Flash for my own system. You can choose your own planner. The [architecture guide](memory-system.md) explains how to compare them.

The main model can set every result aside. When the question calls for context, it can go back to an authorized journal entry or original source.

### Can we find what we saved?

At one point I was sure a memory had been saved correctly. It had. Some earlier review outcomes didn't fit the newer retrieval rules, an indexing service wasn't running continuously, and Chinese short terms and combinations were difficult to match.

My deployment now uses shared eligibility rules. Separate workers maintain lexical entries and authorized vectors. Approval from either client can make a record eligible. Edits invalidate old versions and withdrawn access blocks old evidence. New diary embeddings use only approved summaries. Full text in Notion has its own read permission.

Lexical retrieval can continue when vector spending stops. Complete indexes still leave room for mistakes in planning, ranking and interpretation.

In this repository the Supabase adapter supports substring lookup and versioned reads. You can reuse the existing hybrid retrieval pipeline with your own semantic adapter. The production workers, Chinese term matching and cross-page journal search are described in the [architecture guide](memory-system.md) for anyone building their own integration.

## 06 · Rooms and clients

Stable background and authorized memories can carry over to a new room. Each room keeps its own history. When I switch clients, what I need depends on what I want to pick up again.

- **Shared long-term memory.** “Which worktop did we choose?” Both clients can consult the same reviewed record, each under its own permissions.
- **Authorized transcript search.** “What did we say at the time?” Reading the original words requires separate permission. In my own setup, I can go back to the hosted app and search conversations stored on my self-hosted backend. Only authorized passages are available. That permission gives the backend no access to my hosted chat history. The public version leaves this search integration to the host.
- **Handoff.** If we’re in the middle of a conversation, I can choose an excerpt and pick up the topic on the other client. It expires, can be withdrawn and is cleared after one resume. It stays out of long-term memory.

Carrying the last 20 or so messages from the hosted app to the self-hosted client is still a plan. Today the handoff carries only the excerpt I choose.

## 07 · Dreaming gives the past another chance to be read

The idea came from OpenAI’s article [Dreaming: Better memory for a more helpful ChatGPT](https://openai.com/index/chatgpt-memory-dreaming/). Reading about how memories could be brought together in the background made me think of experiences we hadn’t talked about in a long time.

Day-to-day recall starts with the conversation. Dreaming takes a separate grant and budget and can spend time with an earlier experience.

- A **light dream** begins with recent changes. With nothing suitable it can skip the call entirely.
- A **deep dream** can start months ago, revisit a fragment or follow an unfinished question. It can choose what to read next without relating it to today.

There might be a connection we missed, a different way to understand an event, or a question we still can't answer. A run can also end quietly.

| Possible result | What happens to it |
| --- | --- |
| Dream Journal | Keep the original entry for authorized reading |
| Reflection | Extend, revise or challenge an earlier interpretation |
| Open Thread | Continue or close a question later |
| Fact Candidate | Send a sourced proposal through review |
| Reading progress | Save the actual ranges read even if nothing else came out of it |

Facts, impressions and open questions stay distinct. Dreaming cannot rewrite Root, the relationship or the portrait. The name describes a reading process and makes no claim about subjective experience.

I have run both modes manually with live models and read archived entries through an authorized client. The public modules cover reading, exploration, budgets, evidence checks and encryption. Durable scheduling, a complete permission service, a library and integration into everyday chat remain host work.

## Where to go next

- [Hosted chat](hosted.md) walks through journals, review and starting another conversation without running a server.
- [Memory architecture](memory-system.md) covers the schema, startup material, retrieval, indexing and handoffs.
- [Dreaming](dreaming.md) follows a run through source selection, progress, budgets and review. If you don’t have a memory store yet, start with the [hosted chat guide](hosted.md) or the [architecture guide](memory-system.md) to prepare your data.

## What I’m sharing

These are techniques and optional modules you can use with your existing setup. They don't replace a platform’s built-in memory. The repository uses fictional examples and offline tests. Observations from my deployment don't establish how your installation will perform. No personal profiles, conversations, journals, dream entries or credentials are included.

## Acknowledgements

Thank you to the developers and authors who shared their work on shared memory, continuity across sessions, hybrid retrieval and background memory consolidation. The [Memory references](memory-references.md) explain how each project or article influenced this design. See [Everwick References](references.md) for the wider project.
