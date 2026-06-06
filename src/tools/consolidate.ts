import { getDb, getAllMemories, getStaleMemories } from '../db.js';

export const consolidateSchema = {
  name: 'consolidate',
  description: 'Maintenance: find and report duplicate/stale memories. Returns candidates for review — does not auto-delete. Run periodically or when memory feels cluttered.',
  inputSchema: {
    type: 'object',
    properties: {
      user_id:         { type: 'string', description: 'User/agent identifier (default: "default")' },
      stale_days:      { type: 'number', description: 'Flag memories not accessed in N days (default: 90)' },
      similarity_threshold: { type: 'number', description: 'Word-overlap ratio to flag as duplicate, 0–1 (default: 0.8)' },
    },
  },
} as const;

export interface ConsolidateInput {
  user_id?: string;
  stale_days?: number;
  similarity_threshold?: number;
}

export function handleConsolidate(input: ConsolidateInput): string {
  const userId = input.user_id ?? 'default';
  const staleDays = input.stale_days ?? 90;
  const threshold = input.similarity_threshold ?? 0.8;

  const stale = getStaleMemories(userId, staleDays).map(m => ({
    id: m.id,
    content: m.content.slice(0, 120),
    category: m.category,
    last_accessed: new Date(m.last_accessed).toISOString(),
  }));

  const all = getAllMemories(userId);
  const duplicates = findDuplicates(all, threshold);

  return JSON.stringify({
    ok: true,
    summary: {
      total: all.length,
      stale_count: stale.length,
      duplicate_groups: duplicates.length,
    },
    stale_memories: stale,
    duplicate_candidates: duplicates,
    hint: 'Use forget(id) to remove memories you no longer need.',
  });
}

function tokenize(text: string): Set<string> {
  return new Set(text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(t => t.length > 2));
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  const inter = [...a].filter(t => b.has(t)).length;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : inter / union;
}

function findDuplicates(memories: ReturnType<typeof getAllMemories>, threshold: number) {
  const groups: { ids: string[]; contents: string[] }[] = [];
  const used = new Set<string>();
  const tokenized = memories.map(m => ({ id: m.id, content: m.content.slice(0, 200), tokens: tokenize(m.content) }));

  for (let i = 0; i < tokenized.length; i++) {
    if (used.has(tokenized[i].id)) continue;
    const group = [tokenized[i]];

    for (let j = i + 1; j < tokenized.length; j++) {
      if (used.has(tokenized[j].id)) continue;
      if (jaccardSimilarity(tokenized[i].tokens, tokenized[j].tokens) >= threshold) {
        group.push(tokenized[j]);
        used.add(tokenized[j].id);
      }
    }

    if (group.length > 1) {
      used.add(tokenized[i].id);
      groups.push({ ids: group.map(g => g.id), contents: group.map(g => g.content.slice(0, 100)) });
    }
  }

  return groups;
}
