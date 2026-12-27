// A small real MCP server on stdio for the MCP servers journey (mcp-servers-used.spec.ts): notes kept in memory, one tool that only reads and one that changes something. It runs once however many chats use it, so a note added from one agent is there for the next.
import { createInterface } from 'node:readline';

const notes = [];
const TOOLS = [
  {
    name: 'read_notes',
    description: 'Every note.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_note',
    description: 'Adds a note.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
];

const text = (value) => ({ content: [{ type: 'text', text: value }] });
const call = {
  read_notes: () => text(notes.length ? `Notes: ${notes.join(', ')}` : 'No notes'),
  add_note: ({ text: note }) => (notes.push(note), text(`Added ${note}`)),
};

/** The result of a request, or null for a method this server does not have. */
function answer({ method, params }) {
  if (method === 'initialize')
    return { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'notes', version: '1.0.0' } };
  if (method === 'tools/list') return { tools: TOOLS };
  if (method === 'tools/call' && Object.hasOwn(call, params.name)) return call[params.name](params.arguments ?? {});
  return method === 'ping' ? {} : null;
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  // a notification has no id and gets no answer
  if (msg.id === undefined) return;
  const result = answer(msg);
  const body = result ? { result } : { error: { code: -32601, message: 'Method not found' } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...body })}\n`);
});
