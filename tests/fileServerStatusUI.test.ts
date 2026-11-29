// What a file's code says about its language server (src/components/panels/files/FileServerStatus.tsx, FileCode.tsx): not installed with the command to copy (never run), checking again, a language with none, plain text saying nothing, and each other state's words (setup: tests/support/files-ui-kit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from './support/waitFor.ts';
import './support/dom.ts';
import { one, settle } from './support/shell-panels-kit.ts';
import { fx, act, calls, click, disk, preview } from './support/files-ui-kit.ts';
const { serverStatusText } = await import('../src/components/panels/files/FileServerStatus.tsx');
const { isServerTrusted, resetServerTrust, trustServer } = await import('../src/components/panels/files/serverTrust.ts');

test('a server starts in a folder only once the user says so, and that is remembered', async () => {
  resetServerTrust();
  const r = await preview();
  await settle(act);
  // a second tab of the same folder asks too, and starts with the first one's answer
  const other = await preview('/repo/b.ts');
  await settle(act);
  assert.equal(
    one(r.host, '.file-server-text').textContent,
    'Start the TypeScript language server for this folder? It can run this project’s own code.',
  );
  assert.match(one(r.host, '.file-server').getAttribute('title')!, /may run this project’s own code/);
  assert.equal(calls.filter((c) => c[0] === 'lspOpen').length, 0, 'nothing started yet');
  await click(one(r.host, '.file-server button', 'Start'));
  await settle(act);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'lspOpen'),
    [['lspOpen', '/repo', 'typescript']],
    'opened once for the chat’s folder, shared by both tabs',
  );
  assert.equal(
    one(other.host, '.file-server-text').textContent,
    'No language server: TypeScript language server isn’t installed',
    'the other tab started with the same answer',
  );
  await other.unmount();
  assert.equal(isServerTrusted('/repo', 'typescript'), true);
  assert.equal(isServerTrusted('/elsewhere', 'typescript'), false, 'for this folder only');
  await r.unmount();
  // unreadable or full storage: asked again, or trusted for this window only
  localStorage.setItem('mopilot.languageServerTrust.v1', '{not json');
  resetServerTrust();
  localStorage.setItem('mopilot.languageServerTrust.v1', '{not json');
  assert.equal(isServerTrusted('/repo', 'typescript'), false);
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    },
  });
  try {
    trustServer('/full', 'pyright');
    assert.equal(isServerTrusted('/full', 'pyright'), true, 'trusted for this window even so');
  } finally {
    Object.defineProperty(globalThis, 'localStorage', storage);
  }
  localStorage.setItem('mopilot.languageServerTrust.v1', '{"not":"a list"}');
  resetServerTrust();
  localStorage.setItem('mopilot.languageServerTrust.v1', '{"not":"a list"}');
  assert.equal(isServerTrusted('/repo', 'typescript'), false);
});

test('a server that isn’t installed says which, copies its install command on request, and Check again looks again', async () => {
  resetServerTrust();
  trustServer('/repo', 'typescript');
  const r = await preview();
  await settle(act);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'lspOpen'),
    [['lspOpen', '/repo', 'typescript']],
    'opened for the chat’s folder',
  );
  assert.equal(one(r.host, '.file-server-text').textContent, 'No language server: TypeScript language server isn’t installed');
  assert.match(one(r.host, '.file-server').getAttribute('title')!, /npm install -g typescript-language-server typescript/);
  await click(one(r.host, '.file-server button', 'Copy install command'));
  assert.deepEqual(calls.at(-1), ['copyText', 'npm install -g typescript-language-server typescript']);
  assert.equal(
    calls.some((c) => String(c[0]).startsWith('install')),
    false,
    'nothing installs it',
  );
  fx.lspOpen = async () => ({ ok: false, reason: 'failed', message: 'EACCES' });
  await click(one(r.host, '.file-server button', 'Check again'));
  await settle(act);
  assert.equal(calls.filter((c) => c[0] === 'lspOpen').length, 2);
  assert.equal(one(r.host, '.file-server-text').textContent, 'TypeScript language server couldn’t start: EACCES');
  assert.ok(one(r.host, '.file-server button', 'Restart'));
  await r.unmount();
});

test('a language with no server says so; a plain text file says nothing', async () => {
  disk['/repo/n.md'] = '# Title';
  const md = await preview('/repo/n.md');
  await click(one(md.host, 'button', 'View source'));
  await settle(act);
  assert.equal(one(md.host, '.file-server-text').textContent, 'No language server for Markdown');
  assert.equal(md.host.querySelector('.file-server button'), null);
  await md.unmount();
  disk['/repo/notes.txt'] = 'plain';
  const txt = await preview('/repo/notes.txt');
  await settle(act);
  assert.equal(txt.host.querySelector('.file-server'), null);
  await txt.unmount();
});

test('each state’s words', () => {
  const s = 'Pyright';
  assert.deepEqual(serverStatusText({ kind: 'starting', server: s }), { text: 'Starting Pyright…' });
  assert.equal(serverStatusText({ kind: 'ready', server: s }).text, 'Pyright');
  assert.match(serverStatusText({ kind: 'ready', server: s }).title!, /F12/);
  assert.equal(serverStatusText({ kind: 'shared', server: s }).text, 'Pyright works in this file’s other view');
  assert.equal(serverStatusText({ kind: 'stopped', server: s, message: 'exit code 1' }).text, 'Pyright stopped: exit code 1');
});

test('with its server running the file says so, and go to definition opens the other file beside the chat', async () => {
  const { lspServer, editorView, getState } = await import('./support/files-ui-kit.ts');
  const { jumpToDefinition } = await import('@codemirror/lsp-client');
  const { resetLanguageServers } = await import('../src/components/panels/files/editor/editorLsp.ts');
  resetLanguageServers();
  trustServer('/repo', 'typescript');
  fx.lspOpen = async () => ({ ok: true, id: 'ui-1', server: 'typescript', languageId: 'typescript' });
  lspServer.definition = { uri: 'file:///repo/b.ts', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } };
  const r = await preview();
  await waitFor(async () => (await settle(act), r.host.querySelector('.file-server-ready')), 'the server ready');
  assert.equal(one(r.host, '.file-server-text').textContent, 'TypeScript language server');
  await act(async () => void jumpToDefinition(editorView(r.host)!));
  await waitFor(
    async () => (await settle(act), getState().paneTabs.some((t: any) => t.path === '/repo/b.ts')),
    'the definition’s file opened',
  );
  assert.deepEqual(
    getState()
      .paneTabs.filter((t: any) => t.path === '/repo/b.ts')
      .map((t: any) => [t.kind, t.cwd, t.title]),
    [['file', '/repo', 'b.ts']],
  );
  await r.unmount();
  resetLanguageServers();
});
