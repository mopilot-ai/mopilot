// The Files pane editor's language-server client (src/components/panels/files/editor/editorLsp.ts) against a fake server speaking the protocol: what each editor says, diagnostics, safe hover docs, go to definition into another file, one view per file, a server that stops, won't start or isn't installed, and the idle stop.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { waitFor } from './support/waitFor.ts';
import './support/dom.ts';
import { Compartment, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { forEachDiagnostic } from '@codemirror/lint';
import { LSPPlugin, jumpToDefinition } from '@codemirror/lsp-client';
import { fakeLanguageServer } from './support/fake-language-server.ts';
import { installNativeStub } from './support/ports/native.ts';

const server = fakeLanguageServer();
installNativeStub(server.native);
const lsp = await import('../src/components/panels/files/editor/editorLsp.ts');
const { attachLanguageServer, fileUri, pathOfUri, uriKey, resetLanguageServers, LSP_IDLE_MS, DISPLAY_WAIT_MS, LSP_TIMEOUT_MS } = lsp;
const { trustServer, resetServerTrust } = await import('../src/components/panels/files/serverTrust.ts');

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const until = (check: () => boolean, what: string) => waitFor(check, what, { timeoutMs: 2000 });

/** An editor attached to the server for `path`, with what it was told. */
function editor(path: string, doc = 'const a = 1;\nconst b = a;\n', lang = 'typescript') {
  const slot = new Compartment();
  const view = new EditorView({ parent: document.body.appendChild(document.createElement('div')), doc, extensions: slot.of([]) });
  const statuses: any[] = [];
  const opened: string[] = [];
  const detach = attachLanguageServer(
    {
      view,
      root: '/r',
      path,
      lang,
      install: (ext) => view.dispatch({ effects: slot.reconfigure(ext as Extension) }),
      open: (p) => opened.push(p),
    },
    (s) => statuses.push(s),
  );
  const last = () => statuses.at(-1);
  return { view, statuses, opened, detach: detach!, last, close: () => (detach?.(), view.destroy()) };
}

// the idle stop a closed editor scheduled is not left behind
after(() => resetLanguageServers());

beforeEach(() => {
  resetLanguageServers();
  resetServerTrust();
  trustServer('/r', 'typescript');
  server.received.length = 0;
  server.opens.length = 0;
  server.closes.length = 0;
  server.answer = { ok: true, id: 'srv-1', server: 'typescript', languageId: 'typescript' };
  server.initError = null;
});

test('file URIs: spaces and other characters encoded, a Windows drive kept, another scheme no path', () => {
  assert.equal(fileUri('/a b/c#d.ts'), 'file:///a%20b/c%23d.ts');
  assert.equal(fileUri('C:\\work\\x y.ts'), 'file:///C:/work/x%20y.ts');
  assert.equal(pathOfUri('file:///a%20b/c%23d.ts'), '/a b/c#d.ts');
  assert.equal(pathOfUri('file:///C:/work/x%20y.ts'), 'C:\\work\\x y.ts');
  assert.equal(pathOfUri('file://host/share/a.ts'), '//host/share/a.ts', 'a share keeps its host');
  assert.equal(pathOfUri('file://localhost/a.ts'), '/a.ts');
  assert.equal(pathOfUri('file://'), '/');
  assert.equal(pathOfUri('file:///bad%E0%A4%A'), null, 'a malformed escape names no file');
  assert.equal(pathOfUri('untitled:1'), null);
  // one file however a server writes it
  assert.equal(uriKey('file:///r/app/%28auth%29/b.ts'), uriKey(fileUri('/r/app/(auth)/b.ts')));
  assert.equal(uriKey('file:///c%3A/work/a.ts'), uriKey(fileUri('C:\\work\\a.ts')));
  assert.equal(uriKey('untitled:1'), 'untitled:1');
});

test('a folder the user hasn’t let the server start in asks first, and starts nothing', () => {
  resetServerTrust();
  const a = editor('/r/a.ts');
  assert.deepEqual(a.statuses, [{ kind: 'ask', server: 'TypeScript language server', serverId: 'typescript', root: '/r' }]);
  assert.equal(server.opens.length, 0);
  a.close();
});

test('an editor connects: the server starts in its folder, the file opens there, and its diagnostics and safe docs show', async () => {
  const a = editor('/r/a.ts');
  assert.deepEqual(a.statuses[0], { kind: 'starting', server: 'TypeScript language server' });
  await until(() => a.last()?.kind === 'ready', 'ready');
  assert.equal(server.opens[0][1], '/r');
  assert.equal(server.opens[0][2], 'typescript');
  assert.equal(typeof server.opens[0][0], 'string', 'this page load’s id');
  const init = server.received.find((m) => m.method === 'initialize')!;
  assert.equal(init.params.rootUri, 'file:///r');
  await until(() => server.methods().includes('textDocument/didOpen'), 'didOpen');
  const open = server.received.find((m) => m.method === 'textDocument/didOpen')!;
  assert.deepEqual([open.params.textDocument.uri, open.params.textDocument.languageId], ['file:///r/a.ts', 'typescript']);
  const found: string[] = [];
  await until(() => {
    found.length = 0;
    forEachDiagnostic(a.view.state, (d) => found.push(d.message));
    return found.length > 0;
  }, 'diagnostic');
  assert.deepEqual(found, ['Bad name']);
  // a server's docs are drawn without scripts, handlers or images
  const html = LSPPlugin.get(a.view)!.docToHTML({ kind: 'markdown', value: '**b** <img src=x onerror="alert(1)"><script>x()</script>' });
  assert.match(html, /<strong>b<\/strong>/);
  assert.doesNotMatch(html, /img|onerror|script/);
  // typing reaches the server as a change
  a.view.dispatch({ changes: { from: 0, insert: '// ' } });
  await until(() => server.methods().includes('textDocument/didChange') || (LSPPlugin.get(a.view)!.client.sync(), false), 'didChange');
  a.close();
});

test('go to definition in another file opens it and puts the caret there once its editor shows; one that never shows gives up', async (t) => {
  const a = editor('/r/a.ts');
  await until(() => a.last()?.kind === 'ready', 'ready');
  assert.equal(jumpToDefinition(a.view), true);
  await until(() => a.opened.length > 0, 'opened');
  assert.deepEqual(a.opened, ['/r/b.ts']);
  const b = editor('/r/b.ts', 'one\nconst x = 1;\n');
  await until(() => b.view.state.selection.main.head === 10, 'caret at the definition');
  // a second view of a file the server has: no second document
  const again = editor('/r/a.ts');
  await until(() => again.last()?.kind === 'shared', 'shared');
  again.close();
  // the definition in the same file needs no opening
  server.definition = { uri: 'file:///r/a.ts', range: { start: { line: 1, character: 6 }, end: { line: 1, character: 7 } } };
  jumpToDefinition(a.view);
  await until(() => a.view.state.selection.main.head === 19, 'same-file definition');
  // a file already shown is reached without opening it again
  server.definition = { uri: 'file:///r/b.ts', range: { start: { line: 0, character: 1 }, end: { line: 0, character: 2 } } };
  jumpToDefinition(a.view);
  await until(() => b.view.state.selection.main.head === 1, 'shown file');
  assert.equal(a.opened.length, 1);
  // a server that writes the URI its own way (vscode-uri encodes parentheses and a drive's colon) still lands
  const paren = editor('/r/app/(auth)/p.ts', 'x\nconst p = 1;\n');
  await until(() => paren.last()?.kind === 'ready', 'paren ready');
  server.definition = { uri: 'file:///r/app/%28auth%29/p.ts', range: { start: { line: 1, character: 6 }, end: { line: 1, character: 7 } } };
  jumpToDefinition(a.view);
  await until(() => paren.view.state.selection.main.head === 8, 'encoded URI lands');
  assert.equal(a.opened.length, 1, 'shown already: not opened again');
  paren.close();
  // a URI that is no file moves nothing and opens nothing
  const before = a.view.state.selection.main.head;
  server.definition = { uri: 'untitled:1', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
  jumpToDefinition(a.view);
  await tick(20);
  assert.deepEqual([a.opened.length, a.view.state.selection.main.head], [1, before]);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  server.definition = { uri: 'file:///r/never.ts', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
  jumpToDefinition(a.view);
  await waitFor(() => a.opened.includes('/r/never.ts'), 'the never-shown file opened');
  assert.ok(a.opened.includes('/r/never.ts'));
  t.mock.timers.tick(DISPLAY_WAIT_MS);
  t.mock.timers.reset();
  await tick(5);
  assert.equal(a.view.state.selection.main.head, before, 'gave up: the caret stays');
  // the file showing after the wait gave up opens normally, with nothing waiting on it
  const late = editor('/r/never.ts');
  await until(() => late.last()?.kind === 'ready', 'late ready');
  late.close();
  server.definition = { uri: 'file:///r/b.ts', range: { start: { line: 1, character: 6 }, end: { line: 1, character: 7 } } };
  b.close();
  a.close();
});

test('a server that stops says why in every editor on it; the next editor starts it again', async () => {
  const a = editor('/r/a.ts');
  const b = editor('/r/b.ts');
  await until(() => a.last()?.kind === 'ready' && b.last()?.kind === 'ready', 'ready');
  server.end('other', 'not ours');
  server.send('other', { method: 'window/logMessage', params: { type: 3, message: 'for nobody' } });
  server.end('srv-1', 'TypeScript language server stopped (exit code 1)');
  assert.deepEqual(a.last(), {
    kind: 'stopped',
    server: 'TypeScript language server',
    message: 'TypeScript language server stopped (exit code 1)',
  });
  assert.equal(b.last().kind, 'stopped');
  assert.equal(LSPPlugin.get(a.view), null, 'a stopped server’s client leaves the editor (its requests would never answer)');
  server.answer = { ok: true, id: 'srv-2', server: 'typescript', languageId: 'typescript' };
  const c = editor('/r/c.ts');
  await until(() => c.last()?.kind === 'ready', 'restarted');
  assert.equal(server.opens.length, 2);
  a.close();
  b.close();
  c.close();
});

test('not installed, refused, failing to initialize, an answer of another shape, or no bridge: each says so and leaves nothing running', async () => {
  const answers: [unknown, unknown][] = [
    [
      { ok: false, reason: 'missing', server: { id: 'typescript', name: 'TypeScript language server', install: 'npm i -g x' } },
      { kind: 'missing', server: { id: 'typescript', name: 'TypeScript language server', install: 'npm i -g x' } },
    ],
    [
      { ok: false, reason: 'failed', message: 'EACCES' },
      { kind: 'failed', server: 'TypeScript language server', message: 'EACCES' },
    ],
    [
      { ok: false, reason: 'unsupported' },
      { kind: 'failed', server: 'TypeScript language server', message: 'This file’s folder can’t run a language server' },
    ],
    [undefined, { kind: 'failed', server: 'TypeScript language server', message: 'MoPilot couldn’t start it' }],
    [new Error('ipc gone'), { kind: 'failed', server: 'TypeScript language server', message: 'ipc gone' }],
  ];
  for (const [answer, status] of answers) {
    resetLanguageServers();
    server.answer = answer;
    const a = editor('/r/a.ts');
    await until(() => a.last()?.kind !== 'starting', `answered ${JSON.stringify(answer)} ${JSON.stringify(a.statuses)}`);
    assert.deepEqual(a.last(), status);
    a.close();
  }
  server.answer = 'plain failure';
  server.native.lsp.open = (async () => {
    throw 'plain failure';
  }) as any;
  const plain = editor('/r/a.ts');
  await until(() => plain.last()?.kind === 'failed', 'plain');
  assert.equal(plain.last().message, 'plain failure');
  plain.close();
  server.native.lsp.open = (async (...args: unknown[]) => (server.opens.push(args), server.answer)) as any;
  resetLanguageServers();
  server.answer = { ok: true, id: 'srv-3', server: 'typescript', languageId: 'typescript' };
  server.initError = 'tsserver not found';
  const init = editor('/r/a.ts');
  await until(() => init.last()?.kind === 'failed', 'init failed');
  assert.match(init.last().message, /tsserver not found/);
  assert.deepEqual(server.closes, ['srv-3'], 'the server that would not initialize is stopped');
  init.close();
  // a language with no server attaches nothing
  assert.equal(
    attachLanguageServer({ view: init.view, root: '/r', path: '/r/a.md', lang: 'markdown', install: () => {}, open: () => {} }, () => {}),
    null,
  );
});

test('the last editor leaving stops the server after a while; one coming back meanwhile keeps it', async (t) => {
  const a = editor('/r/a.ts');
  await until(() => a.last()?.kind === 'ready', 'ready');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  a.close();
  t.mock.timers.tick(LSP_IDLE_MS - 1);
  const b = editor('/r/b.ts');
  t.mock.timers.tick(10);
  assert.deepEqual(server.closes, [], 'came back in time');
  b.close();
  t.mock.timers.tick(LSP_IDLE_MS);
  assert.deepEqual(server.closes, ['srv-1']);
  t.mock.timers.reset();
  // detaching before the connection answered installs nothing
  server.answer = { ok: true, id: 'srv-4', server: 'typescript', languageId: 'typescript' };
  const early = editor('/r/a.ts');
  early.detach();
  await tick(20);
  assert.equal(LSPPlugin.get(early.view), null);
  early.view.destroy();
});

test('a second view of a file waits, and takes the file over when the first view closes', async () => {
  const first = editor('/r/a.ts');
  await until(() => first.last()?.kind === 'ready', 'ready');
  const second = editor('/r/a.ts');
  await until(() => second.last()?.kind === 'shared', 'shared');
  first.close();
  await until(() => second.last()?.kind === 'ready', 'took over');
  assert.ok(LSPPlugin.get(second.view));
  // a server that stops while a view waits: the waiting view doesn't take over a stopped client
  const third = editor('/r/a.ts');
  await until(() => third.last()?.kind === 'shared', 'third shared');
  server.end('srv-1', 'gone');
  await tick(10);
  assert.deepEqual([second.last().kind, third.last().kind], ['stopped', 'stopped']);
  assert.equal(LSPPlugin.get(third.view), null);
  third.close();
  second.close();
});

test('every editor leaving before main answered: the server that opened is closed, not left running', async (t) => {
  let answer!: (v: unknown) => void;
  server.native.lsp.open = ((...args: unknown[]) => (server.opens.push(args), new Promise((r) => (answer = r)))) as any;
  try {
    const a = editor('/r/a.ts');
    await waitFor(() => answer, 'main asked to open');
    t.mock.timers.enable({ apis: ['setTimeout'] });
    a.close();
    t.mock.timers.tick(LSP_IDLE_MS);
    t.mock.timers.reset();
    answer({ ok: true, id: 'late-1', server: 'typescript', languageId: 'typescript' });
    await until(() => server.closes.includes('late-1'), 'closed late');
  } finally {
    server.native.lsp.open = (async (...args: unknown[]) => (server.opens.push(args), server.answer)) as any;
  }
});

test('a bridge that fails after main started the server closes it, so the next one doesn’t initialize it twice', async (t) => {
  const send = server.native.lsp.send;
  server.native.lsp.send = () => {
    throw new Error('ipc gone');
  };
  // the client's own timer for the request that never went is run out at once
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const a = editor('/r/a.ts');
    await waitFor(() => a.last()?.kind === 'failed', 'the failure');
    t.mock.timers.tick(LSP_TIMEOUT_MS);
    assert.equal(a.last().message, 'ipc gone');
    assert.deepEqual(server.closes, ['srv-1']);
    a.close();
  } finally {
    server.native.lsp.send = send;
    t.mock.timers.reset();
  }
});
