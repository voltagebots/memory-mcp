#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import { rememberSchema,   handleRemember   } from './tools/remember.js';
import { recallSchema,     handleRecall     } from './tools/recall.js';
import { forgetSchema,     handleForget     } from './tools/forget.js';
import { searchSchema,     handleSearch     } from './tools/search.js';
import { listCategoriesSchema, browseCategorySchema,
         handleListCategories, handleBrowseCategory } from './tools/categories.js';
import { consolidateSchema, handleConsolidate } from './tools/consolidate.js';
import { updateSchema,     handleUpdate     } from './tools/update.js';

const server = new Server(
  { name: 'memory-mcp', version: '0.2.0' },
  { capabilities: { tools: {} } },
);

// Alphabetical, stable order → maximizes provider-side prompt cache hits (goose pattern)
const TOOLS = [
  browseCategorySchema,
  consolidateSchema,
  forgetSchema,
  listCategoriesSchema,
  recallSchema,
  rememberSchema,
  searchSchema,
  updateSchema,
];

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  const a = (args ?? {}) as Record<string, unknown>;

  try {
    let result: string;

    switch (name) {
      case 'remember':        result = handleRemember(a as any);        break;
      case 'recall':          result = handleRecall(a as any);          break;
      case 'forget':          result = handleForget(a as any);          break;
      case 'search_memory':   result = handleSearch(a as any);          break;
      case 'list_categories': result = handleListCategories(a as any);  break;
      case 'browse_category': result = handleBrowseCategory(a as any);  break;
      case 'consolidate':     result = handleConsolidate(a as any);     break;
      case 'update_memory':   result = handleUpdate(a as any);          break;
      default:
        return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: `Unknown tool: ${name}` }) }], isError: true };
    }

    return { content: [{ type: 'text', text: result }] };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: msg }) }], isError: true };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('memory-mcp running\n');
}

main().catch(err => {
  process.stderr.write(`Fatal: ${err}\n`);
  process.exit(1);
});
