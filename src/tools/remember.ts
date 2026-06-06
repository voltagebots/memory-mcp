import { randomUUID } from 'crypto';
import { insertMemory } from '../db.js';

// Strip Unicode tag block (U+E0000-U+E007F) — prompt injection vector via stored content
// goose pattern: real injection vector when external content enters agent prompts
function stripInjectionTags(s: string): string {
  return [...s].filter(c => {
    const cp = c.codePointAt(0) ?? 0;
    return cp < 0xE0000 || cp > 0xE007F;
  }).join('');
}

export const rememberSchema = {
  name: 'remember',
  description: 'Store a memory. Persists across sessions. Optionally assign a category to organise memories (e.g. "preferences", "projects", "people", "work").',
  inputSchema: {
    type: 'object',
    properties: {
      content:    { type: 'string', description: 'The information to remember' },
      category:   { type: 'string', description: 'Category label (default: "general")' },
      user_id:    { type: 'string', description: 'User/agent identifier (default: "default")' },
      confidence: { type: 'number', description: 'How confident this fact is, 0-1 (default: 1.0)' },
    },
    required: ['content'],
  },
} as const;

export interface RememberInput {
  content: string;
  category?: string;
  user_id?: string;
  confidence?: number;
}

export function handleRemember(input: RememberInput): string {
  const now = Date.now();
  const mem = insertMemory({
    id:            randomUUID(),
    user_id:       input.user_id    ?? 'default',
    content:       stripInjectionTags(input.content),
    category:      input.category   ?? 'general',
    created_at:    now,
    last_accessed: now,
    access_count:  0,
    confidence:    input.confidence ?? 1.0,
    superseded_by: null,
  });

  return JSON.stringify({ ok: true, id: mem.id, category: mem.category });
}
