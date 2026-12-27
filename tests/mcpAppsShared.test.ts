// MCP Apps' pure rules: a tool's page address and visibility, the policy a page runs under, what counts as a page and which saved card belongs to a row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS,
  UI_MIME,
  answerStrings,
  callSig,
  cardFor,
  cspOf,
  domainsOf,
  isAppOnly,
  pageOf,
  resourceUriOf,
  resultOf,
  stableJson,
  succeeded,
  uiCapability,
  visibilityOf,
} from '../shared/mcpApps.mjs';

test('a tool names its page under either key, and only as a ui:// address', () => {
  assert.equal(resourceUriOf({ ui: { resourceUri: 'ui://demo/board' } }), 'ui://demo/board');
  assert.equal(resourceUriOf({ 'ui/resourceUri': 'ui://demo/old' }), 'ui://demo/old');
  for (const meta of [null, [], 'x', {}, { ui: { resourceUri: 'https://a.example' } }, { ui: { resourceUri: 3 } }])
    assert.equal(resourceUriOf(meta), null);
  assert.equal(resourceUriOf({ ui: { resourceUri: `ui://${'a'.repeat(LIMITS.uri)}` } }), null);
});

test('a tool is for the model and its page unless it says otherwise', () => {
  assert.deepEqual(visibilityOf(undefined), ['model', 'app']);
  assert.deepEqual(visibilityOf({ ui: { visibility: ['app', 'nobody'] } }), ['app']);
  assert.equal(isAppOnly({ ui: { visibility: ['app'] } }), true);
  assert.equal(isAppOnly({ ui: { visibility: ['model'] } }), false);
  assert.ok(uiCapability().extensions['io.modelcontextprotocol/ui'].mimeTypes.includes(UI_MIME));
});

test('with nothing declared, a page reaches nothing', () => {
  assert.equal(
    cspOf(undefined),
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; object-src 'none'; form-action 'none'; webrtc 'block'; sandbox allow-scripts allow-forms",
  );
});

test('declared domains are the only ones named, and nothing can end a directive or name this computer', () => {
  const bad = [
    'https://localhost:3000',
    'http://plain.example.com',
    'https://127.0.0.1',
    'https://10.0.0.8:80',
    'https://[::1]',
    'https://a.localhost',
    'https://printer.local',
    'https://a.example.com; script-src *',
    'https://a.example.com b.example.com',
    "https://a.example.com'",
    'https://*.com',
    '*',
    'data:',
    7,
  ];
  assert.deepEqual(domainsOf(bad), []);
  assert.deepEqual(domainsOf('https://a.example.com'), []);
  assert.deepEqual(domainsOf(['https://*.example.com:8443/', 'wss://live.example.com']), [
    'https://*.example.com:8443',
    'wss://live.example.com',
  ]);
  assert.equal(domainsOf(Array.from({ length: 40 }, (_, i) => `https://h${i}.example.com`)).length, LIMITS.domains);
  const csp = cspOf({
    ui: {
      csp: {
        resourceDomains: ['https://cdn.example.com'],
        connectDomains: ['https://api.example.com'],
        frameDomains: ['https://maps.example.com'],
        baseUriDomains: ['https://base.example.com'],
      },
    },
  });
  assert.match(csp, /script-src 'unsafe-inline' https:\/\/cdn\.example\.com;/);
  assert.match(csp, /img-src data: blob: https:\/\/cdn\.example\.com;/);
  assert.match(csp, /connect-src https:\/\/api\.example\.com;/);
  assert.match(csp, /frame-src https:\/\/maps\.example\.com;/);
  assert.match(csp, /base-uri https:\/\/base\.example\.com;/);
});

test('only an mcp-app page of a fitting size is a page', () => {
  const uri = 'ui://demo/board';
  const page = pageOf([{ uri, mimeType: 'text/html; profile=mcp-app', text: '<p>hi</p>', _meta: { ui: { prefersBorder: false } } }], uri);
  assert.equal(page?.html, '<p>hi</p>');
  assert.equal(page?.border, false);
  assert.equal(pageOf([{ mimeType: UI_MIME, blob: Buffer.from('<b>b</b>').toString('base64') }], uri)?.html, '<b>b</b>');
  for (const contents of [
    null,
    [null],
    [{ uri, mimeType: 'text/html', text: 'x' }],
    [{ uri: 'ui://other', mimeType: UI_MIME, text: 'x' }],
    [{ uri, mimeType: UI_MIME }],
    [{ uri, mimeType: UI_MIME, blob: '!!!' }],
    [{ uri, mimeType: UI_MIME, text: 'x'.repeat(LIMITS.html + 1) }],
  ])
    assert.equal(pageOf(contents, uri), null);
});

test('an answer is read as a CallToolResult', () => {
  assert.deepEqual(resultOf('done'), { content: [{ type: 'text', text: 'done' }] });
  assert.deepEqual(resultOf(undefined), { content: [] });
  assert.deepEqual(resultOf({ content: 'x', structuredContent: { a: 1 }, _meta: { b: 2 }, isError: true }), {
    content: [{ type: 'text', text: 'x' }],
    structuredContent: { a: 1 },
    _meta: { b: 2 },
    isError: true,
  });
  assert.deepEqual(resultOf({ content: [1], structuredContent: [1] }), { content: [1] });
});

test('a saved card belongs to its own row, after a reload too, and never to a look-alike', () => {
  const item = { id: 'c1', status: 'completed', tool: 'show', arguments: { b: 2, a: [1, undefined] } };
  assert.equal(stableJson({ b: 1, a: undefined, c: [null] }), '{"b":1,"c":[null]}');
  assert.equal(stableJson(undefined), 'null');
  assert.equal(callSig({ tool: 'show' }), 'show\n{}');
  const card = { callId: 'c1', turnId: 't1', sig: callSig(item) };
  const later = { ...card, turnId: 't2' };
  assert.equal(cardFor([card, later], 't2', item), later);
  assert.equal(cardFor([card], 'reloaded', item), card);
  assert.equal(cardFor([card, later], 'reloaded', item), null);
  assert.equal(cardFor([card], 't1', { ...item, arguments: {} }), null);
  assert.equal(cardFor([], 't1', item), null);
  assert.equal(cardFor(null, 't1', item), null);
  assert.equal(cardFor([card], 't1', {}), null);
  // an agent that reuses call ids: a later turn's row never takes an earlier turn's card, and a failed call has none
  assert.equal(cardFor([card], 't2', item, new Set(['t1', 't2'])), null);
  assert.equal(cardFor([card], 'reloaded', item, new Set(['reloaded'])), card);
  assert.equal(cardFor([card], 't1', { ...item, status: 'failed' }), null);
});

test('a call ended well only when it completed with no error', () => {
  assert.equal(succeeded({ status: 'completed' }), true);
  for (const item of [null, { status: 'failed' }, { status: 'completed', error: 'x' }, { status: 'completed', success: false }])
    assert.equal(succeeded(item), false);
  assert.equal(succeeded({ status: 'completed', result: { isError: true } }), false);
  assert.match(answerStrings({ result: { content: [{ type: 'text', text: 'body' }] }, output: ['more', 3] }), /text\nbody\nmore/);
  let deep: unknown = 'bottom';
  for (let i = 0; i < 12; i++) deep = [deep];
  assert.equal(answerStrings({ result: deep }), '');
});
