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

1. **FTS5 rank in JOIN returns 0** — BM25 scoring doesn't propagate through the JOIN correctly in SQLite. Recall works (returns correct matches) but ordering is by insertion order, not relevance rank. Fix in v0.2: use subquery to capture rank before join.

2. **No semantic search** — FTS5 can't find "TypeScript" when the query is "statically typed language". Mitigation: write specific facts. Long-term fix: opt-in embeddings.

3. **No update tool** — to correct a memory, `forget` the old one and `remember` the new one. A dedicated `update_memory` tool with partial update is v0.2 work.

4. **node:sqlite is experimental** — promoted to stable in Node.js 24. For Node 22 users, suppress the warning with `--no-warnings` or set `NODE_NO_WARNINGS=1`.

## Roadmap

| Version | Change |
|---|---|
| v0.2 | Fix FTS5 rank; `update_memory` tool; `--cron` consolidation mode |
| v0.3 | Opt-in embedding fallback (OpenAI / local model); `export` / `import` tools |
| v1.0 | `memkit` — standalone Go/Rust REST+gRPC server wrapping this storage model; multi-node replication |
