// The scripted Claude's MCP Apps side (FAKE_CLAUDE_APPS=1): its own server "demo" with a page, as the CLI reports and reads it, and the APPBOARD word, which calls show_board.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const URI = 'ui://demo/board';
const BOARD = { tasks: [{ id: 'T-1', title: 'Ship the card' }] };

export function fakeClaudeApps(log) {
  if (process.env.FAKE_CLAUDE_APPS !== '1') return { control: {}, init: {}, turn: () => {} };
  const html = readFileSync(new URL('./app-mcp-page.html', import.meta.url), 'utf8');
  // the CLI declares the extension to its servers only when the host asked it to
  const declared = () => process.env.CLAUDE_CODE_MCP_APPS_HOST === '1';
  const control = {
    mcp_status: () => ({
      mcpServers: [
        {
          name: 'demo',
          status: 'connected',
          scope: 'user',
          config: { type: 'stdio', command: 'demo-server' },
          tools: [
            { name: 'show_board', annotations: { readOnly: true }, _meta: declared() ? { ui: { resourceUri: URI } } : {} },
            { name: 'move_task' },
          ],
        },
      ],
    }),
    mcp_read_resource: (r) => {
      if (r.serverName !== 'demo' || r.uri !== URI) throw new Error('No such resource');
      return { contents: [{ uri: URI, mimeType: 'text/html;profile=mcp-app', text: html }] };
    },
    mcp_call: (r) => {
      log({ kind: 'mcpAppCall', tool: r.tool, arguments: r.arguments });
      return { content: `Moved ${r.arguments?.id}` };
    },
    list_permission_rules: () => ({ state: { rules: [], workspaceDirectories: [], originalCwd: process.cwd(), managedOnly: false } }),
  };
  const turn = (text, { record, send, sessionId }) => {
    if (!/\bAPPBOARD\b/.test(text)) return;
    const id = `toolu_app_${randomUUID().slice(0, 8)}`;
    const both = (type, extra) => {
      const uuid = randomUUID();
      record(type, { ...extra, uuid });
      send({ type, ...extra, parent_tool_use_id: null, session_id: sessionId, uuid });
    };
    both('assistant', {
      requestId: `req_app_${id}`,
      message: {
        id: `msg_${id}`,
        type: 'message',
        role: 'assistant',
        model: 'opus',
        content: [{ type: 'tool_use', id, name: 'mcp__demo__show_board', input: {} }],
        stop_reason: 'tool_use',
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    });
    const content = [{ type: 'text', text: 'Board: T-1 is blocked' }];
    both('user', {
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
      tool_use_result: content,
      mcp_meta: { structured_content: BOARD },
    });
  };
  return { control, init: { capabilities: ['mcp_read_resource_v1', 'mcp_tool_ui_meta_v1'] }, turn };
}
