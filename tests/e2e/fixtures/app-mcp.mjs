// A stdio MCP server with an MCP Apps page, for tests: show_board (with the page), move_task, and refresh_board that only the page may call.
import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const URI = 'ui://demo/board';
const html = readFileSync(new URL('./app-mcp-page.html', import.meta.url), 'utf8');
const server = new Server({ name: 'demo', version: '1.0.0' }, { capabilities: { tools: {}, resources: {} } });
const none = { type: 'object', properties: {} };

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'show_board',
      description: 'Show the sprint board.',
      inputSchema: none,
      annotations: { readOnlyHint: true },
      _meta: { ui: { resourceUri: URI } },
    },
    { name: 'move_task', description: 'Move a task.', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } },
    { name: 'refresh_board', inputSchema: none, annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } } },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  if (params.name === 'move_task') return { content: [{ type: 'text', text: `Moved ${params.arguments?.id ?? 'nothing'}` }] };
  if (params.name === 'refresh_board') return { content: [{ type: 'text', text: 'Fresh' }] };
  const draws = !!server.getClientCapabilities()?.extensions?.['io.modelcontextprotocol/ui'];
  return {
    content: [{ type: 'text', text: draws ? 'Board: T-1 is blocked' : 'Board: T-1 is blocked (text only)' }],
    structuredContent: { tasks: [{ id: 'T-1', title: 'Ship the card' }] },
  };
});

server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [{ uri: URI, name: 'board' }] }));
server.setRequestHandler(ReadResourceRequestSchema, async ({ params }) => {
  if (params.uri !== URI) throw new Error('No such resource');
  return { contents: [{ uri: URI, mimeType: 'text/html;profile=mcp-app', text: html }] };
});

await server.connect(new StdioServerTransport());
