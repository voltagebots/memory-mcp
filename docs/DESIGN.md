# Design

## Goal

A drop-in MCP memory server that any agent can use without cloud accounts, API keys, or native compilation. Works offline. Zero external dependencies beyond the MCP SDK.

## Key Decisions

### node:sqlite over better-sqlite3

`better-sqlite3` requires native compilation (node-gyp). Fails on Node.js 25, requires Xcode/build tools, breaks in CI without extra setup.

`node:sqlite` is built into Node.js 22+. Zero compilation, zero dependencies, ships in every Node 22 install. Same synchronous API surface.

Trade-off: `node:sqlite` is marked experimental in Node 22–24. Accepted — it's stable in practice and the API is simple enough to swap if needed.

### FTS5 over vector embeddings

Embeddings require either an API key (OpenAI, Cohere) or a local model (llama.cpp, sentence-transformers). Either adds a hard dependency that breaks the zero-config goal.

SQLite FTS5 with Porter stemmer handles the core use case: recalling facts about a user, project, or domain. It handles morphological variants (`running` → `run`) and multi-word queries well.

Known limitation: FTS5 measures term overlap, not semantic similarity. "I prefer statically typed languages" and "user likes TypeScript" won't match without a shared token. This is acceptable for v0.1 — the agent calling `remember` should write specific, searchable facts.

Embedding-based fallback is on the roadmap as an opt-in when `OPENAI_API_KEY` or a local model path is set.

### Time-decay scoring

Pure FTS relevance returns the most text-similar result, not the most *useful* one. A memory from 6 months ago about a job the user left should rank below a recent one, even if it's a slightly better text match.

Scoring formula:
```
score = confidence × decay × (ftsScore + accessBoost)

decay       = 1 / (1 + age_days / 30)   -- half-weight at 30 days
accessBoost = log(1 + access_count) × 0.1
```

The 30-day half-life is tunable. `access_count` gives a mild boost to memories that have been recalled repeatedly — they're probably important.

### Dual-write (memories + memories_fts)

SQLite FTS5 supports a `content=` option that reads from a backing table, but it requires manual triggers to stay in sync and the trigger syntax is error-prone. Dual-write on INSERT/DELETE is explicit, auditable, and doesn't risk FTS getting out of sync with the base table.

Cost: two writes per insert instead of one. Acceptable — memory writes are infrequent compared to reads.

### Conflict resolution via supersession

This is the core problem the project exists to solve: when a user says "I love my job" in week 1 and "I quit" in week 2, a naive store returns both and the agent hallucinates a synthesis. Vector similarity makes this *worse* — the two facts embed close together and both get retrieved.

The fix is **supersession, not deletion**. When the agent learns a new fact that contradicts an old one, it calls `update_memory(old_id, new_content)`:
- A new memory row is inserted (active)
- The old row's `superseded_by` is set to the new id (archived, not deleted)
- `recall` and `search_memory` filter to `superseded_by IS NULL` — only active facts surface
- Full history remains queryable (`browse_category` with `include_superseded`)

Why this design over alternatives:

- **vs. automatic LLM conflict detection on write** — that needs an LLM call per write, doesn't scale, and duplicates judgment the agent is already doing. The agent reading the conversation is the *best-positioned* component to decide "this contradicts that." Keep the tool dumb, let the agent reason. (goose principle.)
- **vs. hard delete + re-insert** — loses the audit trail. The blog's requirement was to *archive* the old job as history, not erase it. Supersession preserves lineage: you can always answer "where did the user work before?"
- **vs. an `active` boolean** — `superseded_by` carries strictly more information (which fact replaced it), at the same storage cost.

Cost: one nullable column, one tool, zero LLM calls. Scales to millions of rows.

### Confidence score

Callers can flag uncertain facts (e.g., inferred preferences, guesses) with `confidence < 1.0`. This flows into the retrieval score — a low-confidence memory ranks lower than a high-confidence one of similar age and relevance.

Use cases:
- Agent infers "user probably prefers dark mode" → `confidence: 0.6`
- User explicitly states a preference → `confidence: 1.0`
- Fact from secondary source → `confidence: 0.8`

### Injection safety

Any tool that stores external content (user messages, GitHub issues, web pages) is a prompt injection vector via the Unicode tag block (U+E0000–U+E007F). These characters are invisible but interpreted by some LLMs as instructions.

`remember` strips them before storage. Pattern from goose (Rust MCP agent framework).

### consolidate returns candidates, never auto-deletes

Auto-merging memories risks data loss. A "duplicate" might be two facts that look similar but have different context (same job title at two companies). The tool reports candidates; the agent or user decides.

## Alternatives Considered

| Option | Why not |
|---|---|
| mem0 | Cloud-first, paid at scale, Python SDK |
| Letta / MemGPT | Full agent framework, Python-only, heavy |
| Zep | Commercial license for production use |
| Redis | External service, not zero-config |
| Chroma / Qdrant | Require embedding model, not zero-config |

## Known Limitations

1. **No semantic search** — FTS5 can't find "TypeScript" when the query is "statically typed language". This also means a contradiction can only be *resolved* if the agent retrieves the old fact first; if the query tokens don't overlap, the old fact won't surface for supersession. Mitigation: write specific facts; recall broadly before answering. Long-term fix: opt-in embeddings (v0.3).

2. **Supersession is agent-driven, not automatic** — the system does not detect conflicts on its own; it relies on the agent calling `update_memory`. This is intentional (see Design) but means a careless agent can still accumulate contradictions via plain `remember`. Skill-playbook guidance for the agent mitigates this.

3. **node:sqlite is experimental** — promoted to stable in Node.js 24. For Node 22 users, suppress the warning with `--no-warnings` or set `NODE_NO_WARNINGS=1`.

## Resolved

- ~~FTS5 rank in JOIN returns 0~~ — fixed in v0.2 via subquery that captures BM25 `rank` before the JOIN.
- ~~No update tool~~ — `update_memory` added in v0.2 with supersession semantics.

## Roadmap

| Version | Change |
|---|---|
| v0.2 | ✅ FTS5 rank fix; ✅ `update_memory` (supersession); ✅ alphabetical tool ordering for cache |
| v0.3 | `--cron` consolidation mode; opt-in embedding fallback (OpenAI / local model); `export` / `import` |
| v1.0 | `memkit` — standalone Go/Rust REST+gRPC server wrapping this storage model; multi-node replication |
