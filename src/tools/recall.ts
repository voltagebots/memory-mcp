import { searchMemories, touchMemory } from '../db.js';

export const recallSchema = {
  name: 'recall',
  description: 'Retrieve memories relevant to a query. Ranked by relevance + recency (time-decay). Use this before answering questions that require long-term context about the user or project.',
  inputSchema: {
    type: 'object',
    properties: {
      query:    { type: 'string',  description: 'What to look for' },
      user_id:  { type: 'string',  description: 'User/agent identifier (default: "default")' },
      category: { type: 'string',  description: 'Limit recall to a specific category' },
      limit:    { type: 'number',  description: 'Max memories to return (default: 10)' },
    },
    required: ['query'],
  },
} as const;

export interface RecallInput {
  query: string;
  user_id?: string;
  category?: string;
  limit?: number;
}

export function handleRecall(input: RecallInput): string {
  const results = searchMemories(
    input.query,
    input.user_id ?? 'default',
    input.category,
    input.limit ?? 10,
  );

  // Update access tracking
  for (const m of results) touchMemory(m.id);

  if (results.length === 0) {
    return JSON.stringify({ ok: true, memories: [], message: 'No relevant memories found.' });
  }

  const memories = results.map(m => ({
    id:           m.id,
    content:      m.content,
    category:     m.category,
    score:        +m.score.toFixed(3),
    created_at:   new Date(m.created_at).toISOString(),
    last_accessed: new Date(m.last_accessed).toISOString(),
    access_count: m.access_count,
  }));

  return JSON.stringify({ ok: true, memories });
}
