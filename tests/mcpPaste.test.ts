// Pasted MCP configs and typed commands (shared/mcpPaste.mjs, shared/mcpCommand.mjs): the three shapes people paste, an entry that is not a server is named and does not stop the others, and a typed line splits the way a shell would, with nothing expanded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMcpPaste } from '../shared/mcpPaste.mjs';
import { commandLine, splitCommandLine } from '../shared/mcpCommand.mjs';

test('a wrapped map, a bare map and a single entry are each read; every wrapper key tools use is known', () => {
  const entry = { command: 'npx', args: ['-y', 'srv', 5], env: { K: 1 } };
  const stdio = { type: 'stdio', command: 'npx', args: ['-y', 'srv', '5'], env: { K: '1' } };
  for (const key of ['mcpServers', 'servers', 'mcp_servers'])
    assert.deepEqual(parseMcpPaste(JSON.stringify({ [key]: { files: entry } })), {
      specs: [{ name: 'files', launch: stdio }],
      problems: [],
    });
  assert.deepEqual(parseMcpPaste(JSON.stringify({ files: entry })).specs, [{ name: 'files', launch: stdio }]);
  assert.deepEqual(parseMcpPaste(JSON.stringify(entry)).specs, [{ name: 'npx', launch: stdio }]);
  assert.deepEqual(parseMcpPaste(JSON.stringify({ command: '/usr/local/bin/srv' })).specs, [
    { name: 'srv', launch: { type: 'stdio', command: '/usr/local/bin/srv', args: [], env: {} } },
  ]);
  assert.deepEqual(parseMcpPaste(JSON.stringify({ url: 'https://h.example/mcp', headers: { A: 'b', N: 2 } })).specs, [
    { name: 'h.example', launch: { type: 'http', url: 'https://h.example/mcp', headers: { A: 'b', N: '2' } } },
  ]);
  assert.deepEqual(parseMcpPaste(JSON.stringify({ serverUrl: 'not a url' })).specs[0].name, 'server');
  assert.equal(parseMcpPaste(JSON.stringify({ command: '\\' })).specs[0].name, 'server');
  assert.equal(parseMcpPaste(JSON.stringify({ url: 'file:///x' })).specs[0].name, 'server');
});

test('an entry that is not a server is named and the others still come through; text that is not a config says so', () => {
  const r = parseMcpPaste(
    JSON.stringify({
      mcpServers: {
        ok: { url: 'https://a.example/' },
        old: { type: 'sse', url: 'https://o.example' },
        empty: {},
        num: 4,
        http: { type: 'http', command: 'x', url: 'https://b.example' },
      },
    }),
  );
  assert.deepEqual(
    r.specs.map((s) => s.name),
    ['ok', 'http'],
  );
  assert.deepEqual(r.problems, [
    'old uses the older SSE transport, which MoPilot does not run',
    'empty has neither a command nor a URL',
    'num is not an object',
  ]);
  assert.deepEqual(parseMcpPaste('{nope'), { specs: [], problems: ['That is not valid JSON'] });
  assert.deepEqual(parseMcpPaste('[1]'), { specs: [], problems: ['Paste a JSON object'] });
  assert.deepEqual(parseMcpPaste('{}'), { specs: [], problems: ['No servers found in that JSON'] });
  assert.deepEqual(parseMcpPaste('{"type":"sse","url":"https://x.example"}'), {
    specs: [],
    problems: ['The server uses the older SSE transport, which MoPilot does not run'],
  });
});

test('a typed line splits into words: quotes group, a backslash escapes, nothing is expanded, an open quote is not a line', () => {
  assert.deepEqual(splitCommandLine('  npx   -y @a/b '), ['npx', '-y', '@a/b']);
  assert.deepEqual(splitCommandLine(`node "a b.js" 'c d' e\\ f ""`), ['node', 'a b.js', 'c d', 'e f', '']);
  assert.deepEqual(splitCommandLine('echo "say \\"hi\\"" \'$HOME\' $PATH'), ['echo', 'say "hi"', '$HOME', '$PATH']);
  assert.deepEqual(splitCommandLine(''), []);
  assert.equal(splitCommandLine('a "b'), null);
  assert.equal(splitCommandLine("a 'b"), null);
  assert.deepEqual(splitCommandLine('a\\'), ['a\\']);
  assert.deepEqual(splitCommandLine('\\a b'), ['a', 'b']);
  // what is shown is what runs: a line shown for review splits back into the same words
  const words = ['node', 'a b.js', "it's", '', '$HOME'];
  assert.deepEqual(splitCommandLine(commandLine({ type: 'stdio', command: words[0], args: words.slice(1) })), words);
});
