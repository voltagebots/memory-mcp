import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Memory {
  id: string;
  user_id: string;
  content: string;
  category: string;
  created_at: number;
  last_accessed: number;
  access_count: number;
  confidence: number;
  superseded_by: string | null; // id of the memory that replaced this one; NULL = active
}

export interface ScoredMemory extends Memory {
  score: number;
}

let _db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (_db) return _db;

  const dbPath = process.env.MEMORY_DB_PATH ?? `${process.env.HOME}/.memory-mcp/memory.db`;
  const dir = dirname(dbPath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

  _db = new DatabaseSync(dbPath);
  _db.exec("PRAGMA journal_mode = WAL");
  _db.exec("PRAGMA foreign_keys = ON");

  _db.exec(`
    CREATE TABLE IF NOT EXISTS memories (
      id            TEXT PRIMARY KEY,
      user_id       TEXT NOT NULL DEFAULT 'default',
      content       TEXT NOT NULL,
      category      TEXT NOT NULL DEFAULT 'general',
      created_at    INTEGER NOT NULL,
      last_accessed INTEGER NOT NULL,
      access_count  INTEGER NOT NULL DEFAULT 0,
      confidence    REAL    NOT NULL DEFAULT 1.0,
      superseded_by TEXT    DEFAULT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_memories_user    ON memories(user_id);
    CREATE INDEX IF NOT EXISTS idx_memories_cat     ON memories(user_id, category);
    CREATE INDEX IF NOT EXISTS idx_memories_created ON memories(created_at DESC);

    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      id        UNINDEXED,
      user_id   UNINDEXED,
      content,
      category,
      tokenize  = 'porter ascii'
    );
  `);

  migrate(_db);
  return _db;
}

// Additive migrations for DBs created before a column existed. SQLite ADD COLUMN
// is cheap and safe; we check table_info to stay idempotent.
function migrate(db: DatabaseSync): void {
  const cols = db.prepare("PRAGMA table_info(memories)").all() as unknown as { name: string }[];
  const has = (name: string) => cols.some(c => c.name === name);

  if (!has('superseded_by')) {
    db.exec("ALTER TABLE memories ADD COLUMN superseded_by TEXT DEFAULT NULL");
  }
}

export function insertMemory(mem: Memory): Memory {
  const db = getDb();
  db.prepare(`
    INSERT INTO memories (id, user_id, content, category, created_at, last_accessed, access_count, confidence)
    VALUES (:id, :user_id, :content, :category, :created_at, :last_accessed, :access_count, :confidence)
  `).run({
    id: mem.id, user_id: mem.user_id, content: mem.content, category: mem.category,
    created_at: mem.created_at, last_accessed: mem.last_accessed,
    access_count: mem.access_count, confidence: mem.confidence,
  });

  db.prepare(`
    INSERT INTO memories_fts (id, user_id, content, category)
    VALUES (:id, :user_id, :content, :category)
  `).run({ id: mem.id, user_id: mem.user_id, content: mem.content, category: mem.category });

  return mem;
}

// Supersede oldId with newId: marks old as historical (kept for audit), new is active.
// This is how conflicts are resolved — the agent calls update_memory when it learns
// a new fact contradicts an old one. No deletion, full lineage preserved.
export function supersedeMemory(oldId: string, newId: string): boolean {
  const db = getDb();
  const old = db.prepare('SELECT id FROM memories WHERE id = ?').get(oldId) as Memory | undefined;
  if (!old) return false;
  db.prepare('UPDATE memories SET superseded_by = ? WHERE id = ?').run(newId, oldId);
  return true;
}

export function deleteMemory(id: string): boolean {
  const db = getDb();
  const mem = db.prepare('SELECT id FROM memories WHERE id = ?').get(id) as Memory | undefined;
  if (!mem) return false;

  // Remove from FTS
  db.prepare(`
    INSERT INTO memories_fts(memories_fts, id, user_id, content, category)
    SELECT 'delete', id, user_id, content, category FROM memories WHERE id = ?
  `).run(id);

  db.prepare('DELETE FROM memories WHERE id = ?').run(id);
  return true;
}

export function touchMemory(id: string): void {
  getDb().prepare(
    'UPDATE memories SET last_accessed = ?, access_count = access_count + 1 WHERE id = ?'
  ).run(Date.now(), id);
}

export function searchMemories(query: string, userId: string, category?: string, limit = 20): ScoredMemory[] {
  const db = getDb();
  const now = Date.now();
  const ftsQuery = escapeFts(query);

  // Subquery captures BM25 rank before JOIN — rank is a hidden FTS5 column
  // that returns 0 when accessed through an alias in a JOIN context.
  // superseded_by IS NULL → active facts only (conflicts resolved away).
  const rows = category
    ? db.prepare(`
        SELECT m.*, s.fts_rank
        FROM memories m
        JOIN (
          SELECT id, rank AS fts_rank
          FROM memories_fts
          WHERE memories_fts MATCH ?
            AND user_id = ?
          ORDER BY rank
          LIMIT ?
        ) s ON m.id = s.id
        WHERE m.category = ? AND m.superseded_by IS NULL
      `).all(ftsQuery, userId, limit * 3, category)
    : db.prepare(`
        SELECT m.*, s.fts_rank
        FROM memories m
        JOIN (
          SELECT id, rank AS fts_rank
          FROM memories_fts
          WHERE memories_fts MATCH ?
            AND user_id = ?
          ORDER BY rank
          LIMIT ?
        ) s ON m.id = s.id
        WHERE m.superseded_by IS NULL
      `).all(ftsQuery, userId, limit * 3);

  const scored: ScoredMemory[] = (rows as unknown as (Memory & { fts_rank: number })[]).map(r => {
    const ageDays = (now - r.last_accessed) / 86_400_000;
    const decay = 1.0 / (1.0 + ageDays / 30);
    const accessBoost = Math.log1p(r.access_count) * 0.1;
    const ftsScore = -(r.fts_rank); // fts_rank is negative
    const score = r.confidence * decay * (ftsScore + accessBoost);
    return { ...r, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export function listCategories(userId: string): { category: string; count: number; last_updated: number }[] {
  return getDb().prepare(`
    SELECT category, COUNT(*) as count, MAX(last_accessed) as last_updated
    FROM memories
    WHERE user_id = ? AND superseded_by IS NULL
    GROUP BY category
    ORDER BY last_updated DESC
  `).all(userId) as unknown as { category: string; count: number; last_updated: number }[];
}

export function getMemoriesByCategory(userId: string, category: string, includeSuperseded = false): Memory[] {
  const filter = includeSuperseded ? '' : 'AND superseded_by IS NULL';
  return getDb().prepare(`
    SELECT * FROM memories WHERE user_id = ? AND category = ? ${filter} ORDER BY last_accessed DESC
  `).all(userId, category) as unknown as Memory[];
}

export function getMemory(id: string): Memory | undefined {
  return getDb().prepare('SELECT * FROM memories WHERE id = ?').get(id) as unknown as Memory | undefined;
}

export function getStaleMemories(userId: string, olderThanDays: number): Memory[] {
  const cutoff = Date.now() - olderThanDays * 86_400_000;
  return getDb().prepare(`
    SELECT * FROM memories WHERE user_id = ? AND last_accessed < ? ORDER BY last_accessed ASC
  `).all(userId, cutoff) as unknown as Memory[];
}

export function getAllMemories(userId: string): Memory[] {
  return getDb().prepare(`
    SELECT * FROM memories WHERE user_id = ? ORDER BY last_accessed DESC
  `).all(userId) as unknown as Memory[];
}

function escapeFts(q: string): string {
  const clean = q.replace(/['"*]/g, ' ').trim();
  const tokens = clean.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return '""';
  return `"${clean}" OR ${tokens.map(t => `${t}*`).join(' OR ')}`;
}
