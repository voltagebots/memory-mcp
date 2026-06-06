import { searchMemories } from '../db.js';

export const searchSchema = {
  name: 'search_memory',
  description: 'Full-text search across memories. Supports multi-word queries and partial matches. Returns scored results filtered by category if specified.',
  inputSchema: {
    type: 'object',
    properties: {
      query:    { type: 'string', description: 'Search query' },
      user_id:  { type: 'string', description: 'User/agent identifier (default: "default")' },
      category: { type: 'string', description: 'Filter by category' },
      limit:    { type: 'number', description: 'Max results (default: 20)' },
    },
    required: ['query'],
  },
} as const;

export interface SearchInput {
  query: string;
  user_id?: string;
  category?: string;
  limit?: number;
}

export function handleSearch(input: SearchInput): string {
  const results = searchMemories(
    input.query,
    input.user_id ?? 'default',
    input.category,
    input.limit ?? 20,
  );

  return JSON.stringify({
    ok: true,
    count: results.length,
    memories: results.map(m => ({
      id:        m.id,
      content:   m.content,
      category:  m.category,
      score:     +m.score.toFixed(3),
      created_at: new Date(m.created_at).toISOString(),
    })),
  });
}
