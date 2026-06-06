import { listCategories, getMemoriesByCategory } from '../db.js';

export const listCategoriesSchema = {
  name: 'list_categories',
  description: 'List all memory categories for a user with counts and last-updated timestamps.',
  inputSchema: {
    type: 'object',
    properties: {
      user_id: { type: 'string', description: 'User/agent identifier (default: "default")' },
    },
  },
} as const;

export const browseCategorySchema = {
  name: 'browse_category',
  description: 'Return all memories in a specific category, sorted by recency. Useful for loading a full context slice.',
  inputSchema: {
    type: 'object',
    properties: {
      category: { type: 'string', description: 'Category to browse' },
      user_id:  { type: 'string', description: 'User/agent identifier (default: "default")' },
    },
    required: ['category'],
  },
} as const;

export interface ListCategoriesInput { user_id?: string }
export interface BrowseCategoryInput { category: string; user_id?: string }

export function handleListCategories(input: ListCategoriesInput): string {
  const cats = listCategories(input.user_id ?? 'default');
  return JSON.stringify({
    ok: true,
    count: cats.length,
    categories: cats.map(c => ({
      ...c,
      last_updated: new Date(c.last_updated).toISOString(),
    })),
  });
}

export function handleBrowseCategory(input: BrowseCategoryInput): string {
  const mems = getMemoriesByCategory(input.user_id ?? 'default', input.category);
  return JSON.stringify({
    ok: true,
    category: input.category,
    count: mems.length,
    memories: mems.map(m => ({
      id:           m.id,
      content:      m.content,
      created_at:   new Date(m.created_at).toISOString(),
      last_accessed: new Date(m.last_accessed).toISOString(),
      access_count: m.access_count,
      confidence:   m.confidence,
    })),
  });
}
