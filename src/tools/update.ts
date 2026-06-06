import { randomUUID } from 'crypto';
import { insertMemory, supersedeMemory, getMemory } from '../db.js';

// Strip Unicode tag block (U+E0000-U+E007F) — prompt injection vector
function stripInjectionTags(s: string): string {
  return [...s].filter(c => {
    const cp = c.codePointAt(0) ?? 0;
    return cp < 0xE0000 || cp > 0xE007F;
  }).join('');
}

export const updateSchema = {
  name: 'update_memory',
  description: 'Replace an existing memory with corrected/updated information when a new fact CONTRADICTS or supersedes an old one (e.g. user changed jobs, switched languages, updated a preference). The old memory is kept as timestamped history, not deleted — recall returns only the new active fact. Use this instead of remember when resolving a conflict. Use forget only to permanently erase.',
  inputSchema: {
    type: 'object',
    properties: {
      id:         { type: 'string', description: 'ID of the memory being superseded (from recall/search)' },
      content:    { type: 'string', description: 'The new, corrected information' },
      category:   { type: 'string', description: 'Override category (defaults to the old memory\'s category)' },
      confidence: { type: 'number', description: 'Confidence 0-1 for the new fact (default: 1.0)' },
    },
    required: ['id', 'content'],
  },
} as const;

export interface UpdateInput {
  id: string;
  content: string;
  category?: string;
  confidence?: number;
}

export function handleUpdate(input: UpdateInput): string {
  const old = getMemory(input.id);
  if (!old) {
    return JSON.stringify({ ok: false, error: `Memory not found: ${input.id}` });
  }

  const now = Date.now();
  const newId = randomUUID();

  insertMemory({
    id:            newId,
    user_id:       old.user_id,
    content:       stripInjectionTags(input.content),
    category:      input.category   ?? old.category,
    created_at:    now,
    last_accessed: now,
    access_count:  0,
    confidence:    input.confidence ?? 1.0,
    superseded_by: null,
  });

  supersedeMemory(input.id, newId);

  return JSON.stringify({
    ok: true,
    new_id: newId,
    superseded_id: input.id,
    message: `Memory updated. Old fact archived as history, new fact is now active.`,
  });
}
