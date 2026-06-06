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
      confidence    REAL    NOT NULL DEFAULT 1.0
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

  return _db;
}

export function insertMemory(mem: Memory): Memory {
  const db = getDb();
  db.prepare(`
    INSERT INTO memories (id, user_id, content, category, created_at, last_accessed, access_count, confidence)
    VALUES (:id, :user_id, :content, :category, :created_at, :last_accessed, :access_count, :confidence)
  `).run(mem as unknown as Record<string, string | number>);

  db.prepare(`
    INSERT INTO memories_fts (id, user_id, content, category)
    VALUES (:id, :user_id, :content, :category)
  `).run({ id: mem.id, user_id: mem.user_id, content: mem.content, category: mem.category });

  return mem;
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

  const catFilter = category ? 'AND m.category = ?' : '';
  const ftsQuery = escapeFts(query);

  const rows = category
    ? db.prepare(`
        SELECT m.*, fts.rank AS fts_rank
        FROM memories_fts fts
        JOIN memories m ON m.id = fts.id
        WHERE memories_fts MATCH ?
          AND fts.user_id = ?
          AND m.category = ?
        ORDER BY fts.rank
        LIMIT ?
      `).all(ftsQuery, userId, category, limit * 3)
    : db.prepare(`
        SELECT m.*, fts.rank AS fts_rank
        FROM memories_fts fts
        JOIN memories m ON m.id = fts.id
        WHERE memories_fts MATCH ?
          AND fts.user_id = ?
        ORDER BY fts.rank
        LIMIT ?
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
    WHERE user_id = ?
    GROUP BY category
    ORDER BY last_updated DESC
  `).all(userId) as unknown as { category: string; count: number; last_updated: number }[];
}

export function getMemoriesByCategory(userId: string, category: string): Memory[] {
  return getDb().prepare(`
    SELECT * FROM memories WHERE user_id = ? AND category = ? ORDER BY last_accessed DESC
  `).all(userId, category) as unknown as Memory[];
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
