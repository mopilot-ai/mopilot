// src/lib/mcpAdd.ts: what Settings › Connectors › MCP servers › Add builds from the typed fields or a pasted config —
// a key in an address moved out into its own credential when the user asks and nothing else already signs the
// server in, the line a person is shown before it runs, and the pasted text re-built from only the servers kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftOf, EMPTY_FIELDS, lineShown, pasteOf, type Fields } from '../src/lib/mcpAdd.ts';

const fields = (o: Partial<Fields> = {}): Fields => ({ ...EMPTY_FIELDS, ...o });

test('draftOf (address mode): a key in the query is kept apart only when asked and the server signs in no other way; otherwise it stays in the address', () => {
  const addr = 'https://a.example/mcp?api_key=SECRET123VALUEHERE';
  const kept = draftOf('address', fields({ name: 'Team', url: addr }), 'none', true);
  assert.deepEqual(kept.keyed, ['api_key']);
  assert.equal((kept.items[0].spec.launch as any).url, 'https://a.example/mcp');
  assert.equal(kept.items[0].spec.auth, 'urlParam');
  assert.deepEqual(kept.items[0].credential, { type: 'urlParam', param: 'api_key', value: 'SECRET123VALUEHERE' });

  // asked not to keep it apart: the address (and its key) is sent as typed
  const left = draftOf('address', fields({ name: 'Team', url: addr }), 'none', false);
  assert.deepEqual(left.keyed, ['api_key']);
  assert.equal((left.items[0].spec.launch as any).url, addr);
  assert.equal(left.items[0].credential, null);

  // the server already signs in with a token: the key in its address is left alone, never pulled into a second credential
  const bearer = draftOf('address', fields({ name: 'Team', url: addr, token: 'tok' }), 'bearer', true);
  assert.equal((bearer.items[0].spec.launch as any).url, addr);
  assert.equal(bearer.items[0].credential?.type, 'bearer');
});

test('draftOf (paste mode): a keyed address among the pasted servers is named in `keyed`; a paste with none names none', () => {
  const withKey = draftOf(
    'paste',
    fields({ paste: JSON.stringify({ mcpServers: { web: { url: 'https://a.example/mcp?token=SECRET123VALUEHERE' } } }) }),
    'none',
    true,
  );
  assert.deepEqual(withKey.keyed, ['token']);
  const plain = draftOf('paste', fields({ paste: JSON.stringify({ mcpServers: { local: { command: 'node' } } }) }), 'none', true);
  assert.deepEqual(plain.keyed, []);
});

test('draftOf: empty fields build nothing yet, for every mode; a bad command quote or a bad env/header line says why', () => {
  assert.deepEqual(draftOf('command', EMPTY_FIELDS, 'none', true), { items: [], problems: [], keyed: [] });
  assert.deepEqual(draftOf('address', EMPTY_FIELDS, 'none', true), { items: [], problems: [], keyed: [] });
  assert.deepEqual(draftOf('paste', EMPTY_FIELDS, 'none', true), { items: [], problems: [], keyed: [] });
  assert.deepEqual(draftOf('command', fields({ name: 'x', line: '"open' }), 'none', true).problems, ['A quote is left open']);
  assert.deepEqual(draftOf('command', fields({ name: 'x', line: 'node', env: 'bad line' }), 'none', true).problems, [
    'Line 1 is not NAME=value',
  ]);
  assert.deepEqual(draftOf('address', fields({ name: 'x', url: 'https://a.example', headers: 'bad line' }), 'none', true).problems, [
    'Line 1 is not Name: value',
  ]);
  // a bearer address with no token typed yet builds nothing, not a half-made server
  assert.deepEqual(draftOf('address', fields({ name: 'x', url: 'https://a.example' }), 'bearer', true).items, []);
});

test('lineShown: a command shows in full; an address without its query', () => {
  assert.equal(lineShown({ name: 'x', launch: { type: 'stdio', command: 'node', args: ['-e', '0'], env: {} } }), 'node -e 0');
  assert.equal(lineShown({ name: 'x', launch: { type: 'http', url: 'https://a.example/mcp?k=v', headers: {} } }), 'https://a.example/mcp');
});

test('pasteOf: re-serializes a mix of a stdio and an http server, each by its own shape, without the gateway key', () => {
  const json = pasteOf([
    {
      id: '0',
      spec: {} as any,
      original: { name: 'runner', launch: { type: 'stdio', command: 'node', args: [], env: { A: '1' } } },
    } as any,
    {
      id: '1',
      spec: {} as any,
      original: { name: 'web', launch: { type: 'http', url: 'https://a.example/mcp', headers: { X: 'y' } } },
    } as any,
  ]);
  assert.deepEqual(JSON.parse(json), {
    mcpServers: {
      runner: { command: 'node', args: [], env: { A: '1' } },
      web: { url: 'https://a.example/mcp', headers: { X: 'y' } },
    },
  });
});
