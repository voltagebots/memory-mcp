# memory-mcp

Self-hostable MCP memory server for LLM agents. Persistent, structured, zero external dependencies.

Built on `node:sqlite` (built-in Node.js 22+) — no native compilation, no cloud required.

## Tools

| Tool | Description |
|---|---|
| `remember` | Store a fact with optional category + confidence |
| `recall` | Retrieve relevant memories ranked by relevance × time-decay |
| `forget` | Permanently delete a memory by ID |
| `search_memory` | Full-text search with optional category filter |
| `list_categories` | List all categories with counts + last-updated |
| `browse_category` | Load all memories in a category |
| `consolidate` | Find stale/duplicate memory candidates for pruning |

## Usage

### Claude Desktop

```json
{
  "mcpServers": {
    "memory": {
      "command": "npx",
      "args": ["-y", "@voltagebots/memory-mcp"],
      "env": {
        "MEMORY_DB_PATH": "/Users/you/.memory-mcp/memory.db"
      }
    }
  }
}
```

### Claude Code (global)

```json
// ~/.claude/settings.json
{
  "mcpServers": {
    "memory": {
      "command": "node",
      "args": ["/path/to/memory-mcp/dist/index.js"],
      "env": {
        "MEMORY_DB_PATH": "/Users/you/.memory-mcp/memory.db"
      }
    }
  }
}
```

## Config

| Env var | Default | Description |
|---|---|---|
| `MEMORY_DB_PATH` | `~/.memory-mcp/memory.db` | SQLite DB path |

## Install from source

```bash
git clone https://github.com/voltagebots/memory-mcp
cd memory-mcp
npm install --ignore-scripts
npm run build
```

Requires Node.js 22+.

## Design

- **Tiered retrieval**: summaries (categories) → atomic facts (recall) → raw content (browse_category)
- **Time-decay scoring**: recent + frequently accessed memories rank higher
- **Conflict-safe**: confidence score lets callers flag uncertain facts; `forget` + `remember` replaces stale data
- **Injection-safe**: Unicode tag block (U+E0000–U+E007F) stripped from all stored content
- **Multi-user**: all queries scoped by `user_id` (default: `"default"`)

## Use cases

- **Personal assistant**: remember user preferences, life context, ongoing projects across sessions
- **Security agents**: persist confirmed findings, false positives, service topology — don't re-derive each session
- **CRM agents**: customer preferences, last interaction, role changes with proper conflict handling
- **Dev agents**: project decisions, debugging patterns, architecture notes across coding sessions

## Roadmap

- [ ] Fix FTS5 rank in JOIN (score currently returns 0; ordering works, ranking doesn't)
- [ ] `update_memory` tool for in-place edits
- [ ] Nightly consolidation cron mode (`--cron` flag)
- [ ] Embedding-based fallback when FTS returns no results
- [ ] `memkit` — Go/Rust REST+gRPC server wrapping this same storage model

## License

MIT
