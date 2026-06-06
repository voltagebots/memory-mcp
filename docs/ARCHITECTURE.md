# Architecture

## System Overview

```
Claude / any MCP client
        │
        │  JSON-RPC over stdio
        ▼
  ┌─────────────┐
  │  MCP Server │  src/index.ts
  │  (Node.js)  │  — routes tool calls
  └──────┬──────┘
         │
    ┌────┴─────┐
    │  Tools   │  src/tools/*.ts
    │  Layer   │  — validates input, formats output
    └────┬─────┘
         │
    ┌────┴─────┐
    │    DB    │  src/db.ts
    │  Layer   │  — SQL queries, scoring, FTS
    └────┬─────┘
         │
    ┌────┴──────────────────┐
    │      SQLite           │  ~/.memory-mcp/memory.db
    │  memories table       │  — structured facts
    │  memories_fts (FTS5)  │  — full-text index
    └───────────────────────┘
```

## Components

### MCP Server (`src/index.ts`)
Stdio transport. Registers 7 tools, routes `tools/call` requests, catches errors. Stateless — all state lives in SQLite.

### Tools Layer (`src/tools/`)

| File | Tools |
|---|---|
| `remember.ts` | `remember` |
| `recall.ts` | `recall` |
| `forget.ts` | `forget` |
| `search.ts` | `search_memory` |
| `categories.ts` | `list_categories`, `browse_category` |
| `consolidate.ts` | `consolidate` |
| `update.ts` | `update_memory` |

Tools are registered in alphabetical order (goose prompt-cache pattern — stable ordering maximizes provider-side cache hits across calls).

Each tool file exports a schema (for MCP tool registration) and a handler (pure function → JSON string).

### DB Layer (`src/db.ts`)
Singleton `DatabaseSync` connection. Manages:
- Schema init (tables + FTS virtual table)
- CRUD on `memories`
- Dual-write to `memories_fts` on insert/delete
- Scored search (FTS + time-decay)

## Data Model

```sql
memories (
  id            TEXT PRIMARY KEY,   -- UUID v4
  user_id       TEXT,               -- tenant scoping
  content       TEXT,               -- the fact to remember
  category      TEXT,               -- e.g. "preferences", "projects"
  created_at    INTEGER,            -- epoch ms
  last_accessed INTEGER,            -- epoch ms, updated on recall
  access_count  INTEGER,            -- incremented on recall
  confidence    REAL,               -- 0.0–1.0, caller-assigned
  superseded_by TEXT                -- id of replacing memory; NULL = active fact
)

memories_fts (FTS5 virtual table)
  id, user_id, content, category
  tokenizer: porter ascii
```

## Write Pipeline

```
input content
     │
     ▼
strip unicode tag block (U+E0000–U+E007F)   ← injection safety
     │
     ▼
INSERT INTO memories
INSERT INTO memories_fts                    ← dual-write for FTS
     │
     ▼
return { ok, id, category }
```

## Retrieval Pipeline

```
query string
     │
     ▼
escapeFts()  →  "phrase" OR token1* OR token2*
     │
     ▼
FTS5 MATCH  JOIN  memories
(filtered by user_id, optional category)
     │
     ▼
for each result:
  age_days   = (now - last_accessed) / 86400000
  decay      = 1 / (1 + age_days / 30)
  accessBoost = log(1 + access_count) × 0.1
  ftsScore   = -fts.rank              ← BM25, negated
  score      = confidence × decay × (ftsScore + accessBoost)
     │
     ▼
sort descending by score → top N
     │
     ▼
touchMemory(id) for each result     ← update last_accessed + count
     │
     ▼
return scored memories
```

## Memory Lifecycle

```
remember()          recall() / search_memory()       forget()
    │                        │                           │
    ▼                        ▼                           ▼
INSERT memories        FTS search +               DELETE memories
INSERT memories_fts    time-decay score           DELETE from FTS
                       UPDATE last_accessed
                       UPDATE access_count
                            │
                            ▼
                       consolidate()
                       (periodic — find stale/dupes, returns candidates)
```

## Multi-tenancy

All queries are scoped by `user_id`. Default is `"default"`. No cross-tenant data leakage — every SELECT, INSERT, and DELETE includes `user_id` in the WHERE clause.

## Configuration

| Env var | Default | Effect |
|---|---|---|
| `MEMORY_DB_PATH` | `~/.memory-mcp/memory.db` | SQLite file location |

Directory is created automatically if missing.
