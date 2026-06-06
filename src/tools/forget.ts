import { deleteMemory } from '../db.js';

export const forgetSchema = {
  name: 'forget',
  description: 'Permanently delete a memory by ID. Use when information is outdated, incorrect, or the user requests deletion.',
  inputSchema: {
    type: 'object',
    properties: {
      id: { type: 'string', description: 'Memory ID (from remember or recall)' },
    },
    required: ['id'],
  },
} as const;

export interface ForgetInput { id: string }

export function handleForget(input: ForgetInput): string {
  const deleted = deleteMemory(input.id);
  return JSON.stringify({ ok: deleted, id: input.id, message: deleted ? 'Memory deleted.' : 'Memory not found.' });
}
