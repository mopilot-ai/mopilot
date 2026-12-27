// Settings › Connectors › MCP servers › Import (pages/settings/McpServerImport.tsx) over a fake gateway bridge: the servers found in Claude Code's and Codex's configs with their exact commands, copying the chosen ones, what cannot be ticked, and every refusal told; with the panels closing when their button is pressed again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  byLabel,
  byText,
  click,
  container,
  detailOf,
  f,
  ok,
  openServer,
  render,
  sent,
  server,
  settle,
  type,
  unmount,
} from './support/mcpServersUi.ts';

test('Import: the servers found with where they are and their exact command; chosen ones are copied; one that cannot be copied or is there already cannot be ticked', async () => {
  ok([]);
  f.found = [
    {
      id: 'claude:files',
      name: 'files',
      from: 'Claude Code',
      transport: 'stdio',
      command: 'npx files',
      secrets: ['API_KEY'],
      already: false,
      problem: null,
    },
    {
      id: 'codex:web',
      name: 'web',
      from: 'Codex',
      transport: 'http',
      command: 'https://web.example/mcp',
      secrets: [],
      already: false,
      problem: null,
    },
    {
      id: 'claude:dup',
      name: 'dup',
      from: 'Claude Code',
      transport: 'http',
      command: 'https://dup.example/',
      secrets: [],
      already: true,
      problem: null,
    },
    {
      id: 'claude:bad',
      name: 'bad',
      from: 'Claude Code',
      transport: 'http',
      command: 'http://bad.example/',
      secrets: [],
      already: false,
      problem: 'Needs an https address',
    },
  ];
  await render();
  await click(byText('Import'));
  const panel = container.querySelector('[aria-label="Import MCP servers"]')!;
  assert.match(panel.textContent!, /files.*Claude Code.*npx files.*Keeps API_KEY \(values stay hidden\)/);
  assert.match(panel.textContent!, /Already added/);
  assert.match(panel.textContent!, /Needs an https address/);
  const boxes = [...panel.querySelectorAll('input[type=checkbox]')] as HTMLInputElement[];
  assert.deepEqual(
    boxes.map((b) => b.disabled),
    [false, false, true, true],
  );
  assert.equal(byText('Import', panel).disabled, true);
  await click(boxes[1]);
  assert.doesNotMatch(panel.textContent!, /Commands run on your computer/);
  await click(boxes[0]);
  await click(boxes[1]);
  assert.match(panel.textContent!, /Commands run on your computer once imported/);
  f.importAnswer = { ok: true, added: 1, failed: [{ id: 'claude:files', error: 'It changed since you looked at it' }] };
  await click(byText('Import 1', panel));
  assert.deepEqual(sent('import'), [['import', [{ id: 'claude:files', command: 'npx files' }]]]);
  // the failure shows beside its own row, named by its position, not a toast of joined sentences
  assert.match(panel.textContent!, /It changed since you looked at it/);
  assert.equal(f.calls.filter((c: any[]) => c[0] === 'toast').length, 0);
  assert.ok(container.querySelector('[aria-label="Import MCP servers"]'));
  // a partial failure reads the list again, so the panel never stays stale
  assert.equal(sent('importList').length, 2);
  f.importAnswer = { ok: true, added: 1, failed: [] };
  await click(byText('Import 1', panel));
  assert.deepEqual(
    f.calls.find((c: any[]) => c[0] === 'toast'),
    ['toast', 'Imported 1 server', 'success'],
  );
  assert.equal(container.querySelector('[aria-label="Import MCP servers"]'), null);
});

test('Import: more than one server says "N servers", both when they all copy and when some still fail', async () => {
  ok([]);
  f.found = [
    { id: 'a:1', name: 'one', from: 'Claude Code', transport: 'stdio', command: 'npx one', secrets: [], already: false, problem: null },
    { id: 'a:2', name: 'two', from: 'Claude Code', transport: 'stdio', command: 'npx two', secrets: [], already: false, problem: null },
    { id: 'a:3', name: 'three', from: 'Claude Code', transport: 'stdio', command: 'npx three', secrets: [], already: false, problem: null },
  ];
  await render();
  await click(byText('Import'));
  const panel = container.querySelector('[aria-label="Import MCP servers"]')!;
  const boxes = [...panel.querySelectorAll('input[type=checkbox]')] as HTMLInputElement[];
  for (const b of boxes) await click(b);
  f.importAnswer = { ok: true, added: 2, failed: [{ id: 'a:3', error: 'It changed since you looked at it' }] };
  await click(byText('Import 3', panel));
  assert.match(panel.textContent!, /Imported 2 servers/);
  // a full success (nothing failed) of more than one server says "N servers" too, and closes
  f.importAnswer = { ok: true, added: 2, failed: [] };
  await click(byText('Import 1', panel));
  assert.deepEqual(
    f.calls.find((c: any[]) => c[0] === 'toast'),
    ['toast', 'Imported 2 servers', 'success'],
  );
  assert.equal(container.querySelector('[aria-label="Import MCP servers"]'), null);
});

test('Import: nothing found, a refused list, a refused import and a thrown one are each said', async () => {
  ok([]);
  await render();
  await click(byText('Import'));
  assert.match(container.textContent!, /No servers found in their configs/);
  await click(byText('Cancel'));
  f.fail = 'Not now';
  await click(byText('Import'));
  await settle();
  assert.match(container.textContent!, /Not now/);
  await click(byText('Cancel'));
  f.fail = null;
  f.importThrows = 'bridge';
  await click(byText('Import'));
  await settle();
  assert.match(container.textContent!, /bridge/);
  await click(byText('Cancel'));
  f.importThrows = null;
  f.found = [
    { id: 'a', name: 'a', from: 'Codex', transport: 'http', command: 'https://a.example/', secrets: [], already: false, problem: null },
  ];
  await click(byText('Import'));
  await click(container.querySelector('input[type=checkbox]')!);
  f.importAnswer = { ok: false, error: 'Closed' };
  await click(byText('Import 1'));
  assert.match(container.textContent!, /Closed/);
  f.importThrows2 = 'bridge';
  await click(byText('Import 1'));
  assert.match(container.textContent!, /bridge/);
  f.importThrows2 = null;
  f.importAnswer = { ok: true, added: 1, failed: [] };
  await click(byText('Import 1'));
  assert.equal(container.querySelector('[aria-label="Import MCP servers"]'), null);
});

test('a token the gateway then refuses is told, the server is taken out again, the typed token stays; a call that throws something that is not an Error is told in its own words', async () => {
  ok([server({ key: 'k1', name: 'Team', credential: 'saved', auth: 'oauth' })]);
  await render();
  await click(byText('Add'));
  await click(byText('Address'));
  await type(byLabel('Name'), 'Team2');
  await type(byLabel('Address'), 'https://team2.example/mcp');
  await click(byText('Token'));
  await type(byLabel('Token'), 'tok');
  f.connectFail = 'Token refused';
  await click(byText('Add', container.querySelector('.mcp-actions')!));
  assert.deepEqual(sent('remove'), [['remove', 'k-Team2']]);
  assert.match(container.textContent!, /The key was not saved: Token refused/);
  assert.ok(byLabel('Token'), 'the typed token is not lost');
  f.connectFail = null;
  f.throwsRaw = 'raw failure';
  await click(byText('Add', container.querySelector('.mcp-actions')!));
  assert.match(container.textContent!, /raw failure/);
  f.throwsRaw = null;
  await click(byText('Cancel'));
  f.throwsRaw = 'raw failure';
  await openServer('k1');
  await click(byText('Sign out', detailOf('k1')!));
  assert.deepEqual(f.calls.at(-1), ['toast', 'raw failure', 'error']);
});

test('Import and Add close when their button is pressed again; a late list after the page is gone changes nothing; a raw import failure is told', async () => {
  ok([]);
  await render();
  await click(byText('Import'));
  assert.ok(container.querySelector('[aria-label="Import MCP servers"]'));
  await click(byText('Import', container.querySelector('.settings-group-head')!));
  assert.equal(container.querySelector('[aria-label="Import MCP servers"]'), null);
  await click(byText('Add'));
  await click(byText('Add', container.querySelector('.settings-group-head')!));
  assert.equal(container.querySelector('[aria-label="Add an MCP server"]'), null);
  f.importThrowsRaw = 'raw list';
  await click(byText('Import'));
  await settle();
  assert.match(container.textContent!, /raw list/);
  f.importThrowsRaw = null;
  await click(byText('Cancel'));
  f.found = [
    { id: 'a', name: 'a', from: 'Codex', transport: 'http', command: 'https://a.example/', secrets: [], already: false, problem: null },
  ];
  await click(byText('Import'));
  await click(container.querySelector('input[type=checkbox]')!);
  f.importThrowsRaw2 = 'raw import';
  await click(byText('Import 1'));
  assert.match(container.textContent!, /raw import/);
  f.importThrowsRaw2 = null;
  // a list that answers after the page was closed is dropped
  let release: () => void = () => {};
  await unmount();
  f.gate = new Promise<void>((r) => (release = r));
  await render();
  await unmount();
  release();
  await settle();
});
