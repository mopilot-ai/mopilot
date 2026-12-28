// Code navigation in a file view (files/useFileNav.tsx, FileNav.tsx) as a person uses it: F12 and ⇧F12, the list, back and forward, and a lookup stopped by Esc, typing or a file switch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  A,
  B,
  act,
  button,
  calls,
  caretLine,
  click,
  disk,
  f12,
  fake,
  folderNav,
  fx,
  getState,
  isMac,
  key,
  lspServer,
  native,
  open,
  openWorkspaceFile,
  preview,
  put,
  resetFileNav,
  rows,
  setFileDraft,
  setState,
  settle,
  shown,
  title,
  typesElsewhere,
  until,
  view,
  walk,
} from './support/file-nav-kit.ts';

test('Find and "Go to line…" open their own bars from the header and the menu', async () => {
  const r = await open();
  await click(button(r.host, 'Find in file')!);
  await click(r.host.querySelector('[title="File actions"]')!);
  await click([...r.host.querySelectorAll('button')].find((b) => b.textContent!.startsWith('Go to line'))!);
  assert.ok(r.host.querySelector('[aria-label="Go to line"]'));
  await r.unmount();
});

const SEARCHED = 'function start() {\n  greet();\n}\n';

test('F12 jumps into another file; back and forward walk there, and two quick presses step twice', async () => {
  const r = await open();
  put(r.host, 'greet();');
  assert.equal(button(r.host, 'Previous place'), null);
  await f12(r.host);
  await until(() => shown(r.host) === 'b.ts' && caretLine(r.host) === 1, 'at the definition');
  assert.equal(folderNav('/repo').pending, null);
  await click(button(r.host, 'Previous place')!);
  await until(() => shown(r.host) === 'a.ts' && caretLine(r.host) === 4, 'back');
  assert.equal(button(r.host, 'Previous place')!.disabled, true);
  await click(button(r.host, 'Next place')!);
  await until(() => shown(r.host) === 'b.ts', 'forward');
  await walk(true);
  await until(() => shown(r.host) === 'a.ts', 'back by key');
  await walk(false);
  await until(() => shown(r.host) === 'b.ts', 'forward by key');
  // ⌃G's jump is recorded too
  const go = async (line: string) => {
    await key(view(r.host).contentDOM, { key: 'g', ctrlKey: true });
    const input = r.host.querySelector<HTMLInputElement>('[aria-label="Go to line"]')!;
    const set = Object.getOwnPropertyDescriptor((window as any).HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      set.call(input, line);
      input.dispatchEvent(new (window as any).Event('input', { bubbles: true }));
    });
    await key(input, { key: 'Enter' });
  };
  disk['/repo/b.ts'] = `${B}${'\n'.repeat(30)}`;
  await click(button(r.host, 'Refresh preview')!);
  await until(() => view(r.host).state.doc.lines > 30, 'longer');
  await go('30');
  assert.deepEqual(
    folderNav('/repo').back.map((p) => p.line),
    [4, 1],
  );
  await r.unmount();
});

test('a key pressed while the next file is still being read steps too', async (t) => {
  const r = await open();
  put(r.host, 'greet();');
  await f12(r.host);
  await until(() => shown(r.host) === 'b.ts' && caretLine(r.host) === 1, 'at the definition');
  // the step's first read asks whether the file is still there, the next one is for showing it
  const read = native.fs.readText;
  let show!: () => void;
  const slow = new Promise<void>((resolve) => (show = resolve));
  let reads = 0;
  t.mock.method(native.fs as any, 'readText', async (path: string) => {
    if (path === '/repo/a.ts' && ++reads > 1) await slow;
    return read(path);
  });
  await walk(true);
  await until(() => shown(r.host) === 'a.ts', 'on the way back');
  assert.equal(r.host.querySelector('.cm-content'), null);
  assert.equal(document.activeElement, r.host.querySelector('.file-view'));
  await walk(false);
  await until(() => shown(r.host) === 'b.ts' && caretLine(r.host) === 1, 'forward again');
  assert.equal(document.activeElement, view(r.host).contentDOM);
  show();
  await r.unmount();
});

test('one who types elsewhere while the answer is on its way keeps the keyboard', async () => {
  const answers: ((found: unknown) => void)[] = [];
  fx.textSearch = (_cwd, q) => (q ? new Promise((resolve) => answers.push(resolve)) : Promise.resolve({ matches: [], truncated: false }));
  disk['/repo/a.ts'] = SEARCHED;
  const r = await open();
  const message = document.body.appendChild(document.createElement('textarea'));
  put(r.host, 'greet();');
  await f12(r.host);
  await until(() => answers.length === 1, 'asked for the definition');
  message.focus();
  answers[0]({ matches: [{ path: 'b.ts' }], truncated: false });
  await until(() => shown(r.host) === 'b.ts' && r.host.querySelector('.cm-content') && caretLine(r.host) === 1, 'the definition');
  assert.equal(document.activeElement, message);
  // a list that comes late leaves it there as well
  await f12(r.host, true);
  await until(() => answers.length === 2, 'asked for the references');
  message.focus();
  answers[1]({ matches: [{ path: 'a.ts' }], truncated: true });
  await until(() => title(r.host)?.startsWith('References to'), 'the references');
  assert.equal(document.activeElement, message);
  message.remove();
  await r.unmount();
});

test('typing elsewhere is a text field or a page in a frame outside the file views, and nothing else', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const at = (html: string) => {
    host.innerHTML = html;
    host.querySelector<HTMLElement>('[data-at]')!.focus();
    assert.equal(document.activeElement, host.querySelector('[data-at]'), html);
    return typesElsewhere();
  };
  for (const field of ['<input data-at>', '<textarea data-at></textarea>', '<div contenteditable="true" tabindex="0" data-at></div>'])
    assert.deepEqual([at(field), at(`<div class="file-view">${field}</div>`)], [true, false], field);
  assert.equal(at('<iframe tabindex="0" data-at></iframe>'), true);
  assert.equal(at('<button data-at></button>'), false);
  host.remove();
  assert.equal(typesElsewhere(), false);
});

test('a gone file is passed over, and a step that cannot read says so', async () => {
  const r = await open();
  put(r.host, 'greet();');
  await f12(r.host);
  await until(() => shown(r.host) === 'b.ts', 'jumped');
  disk['/repo/a.ts'] = 'throw';
  await click(button(r.host, 'Previous place')!);
  await until(() => getState().toasts.some((t: any) => /Couldn't go back/.test(t.text)), 'said');
  delete disk['/repo/a.ts'];
  await click(button(r.host, 'Previous place')!);
  await until(() => folderNav('/repo').back.length === 0, 'dropped');
  assert.equal(shown(r.host), 'b.ts');
  await r.unmount();
});

test('several answers are listed with each line; arrows and Enter pick, the list stays until it is closed', async () => {
  disk['/repo/c.ts'] = 'export function greet() {}\n';
  fx.textSearch = async () => ({ matches: [{ path: 'b.ts' }, { path: 'c.ts' }], truncated: true });
  disk['/repo/a.ts'] = 'greet();\n';
  const r = await open();
  put(r.host, 'greet');
  await f12(r.host);
  await until(() => title(r.host) === 'Definitions of greet', 'listed');
  assert.deepEqual(rows(r.host), ['b.ts:1export function greet() {}', 'c.ts:1export function greet() {}']);
  assert.match(r.host.querySelector('.file-nav-note')!.textContent!, /More results are not shown\./);
  const list = r.host.querySelector('.file-nav-list')!;
  assert.equal(document.activeElement, list);
  await key(list, { key: 'ArrowDown' });
  await key(list, { key: 'ArrowDown' });
  await key(list, { key: 'ArrowUp' });
  await key(list, { key: 'ArrowDown' });
  await key(list, { key: 'x' });
  await key(list, { key: 'Enter' });
  await until(() => shown(r.host) === 'c.ts', 'picked');
  assert.equal(title(r.host), 'Definitions of greet');
  await click(r.host.querySelectorAll('.file-nav-row')[0]);
  await until(() => shown(r.host) === 'b.ts', 'picked another');
  // Enter on Close is that button's press: it picks no row
  await key(r.host.querySelector('.file-nav-list')!, { key: 'ArrowDown' });
  await key(button(r.host, 'Close Definitions of greet')!, { key: 'Enter' });
  await settle(act);
  assert.equal(shown(r.host), 'b.ts');
  await key(r.host.querySelector('.file-nav-list')!, { key: 'Escape' });
  assert.equal(r.host.querySelector('.file-nav'), null);
  assert.equal(document.activeElement, view(r.host).contentDOM);
  await r.unmount();
});

test('⇧F12 lists references, a pick in the same file moves the caret, and none says so', async () => {
  const r = await open();
  fx.textSearch = async () => ({ matches: [{ path: 'a.ts' }, { path: 'b.ts' }], truncated: false });
  put(r.host, 'greet();');
  await f12(r.host, true);
  await until(() => title(r.host) === 'References to greet', 'listed');
  assert.equal(rows(r.host).length, 2);
  await click(r.host.querySelector('.file-nav-row')!);
  await until(() => caretLine(r.host) === 1, 'same file');
  assert.equal(shown(r.host), 'a.ts');
  disk['/repo/a.ts'] = 'const lonely = 1;\n';
  await click(button(r.host, 'Refresh preview')!);
  await until(() => view(r.host).state.doc.lines === 2, 'read again');
  put(r.host, 'lonely');
  await f12(r.host, true);
  await until(() => r.host.textContent!.includes('No other references found'), 'none');
  await r.unmount();
});

test('the menu acts at the caret; a home folder searches the file alone and says so', async () => {
  setState(() => ({ home: '/repo' }));
  const r = await open();
  put(r.host, 'greet();');
  const item = async (name: string) => {
    await click(r.host.querySelector('[title="File actions"]')!);
    await click([...r.host.querySelectorAll('button')].find((b) => b.textContent!.startsWith(name))!);
  };
  await item('Go to definition');
  await until(() => r.host.textContent!.includes('Open a project folder to search other files.'), 'said');
  assert.equal(calls.filter((c) => c[0] === 'text').length, 0);
  // one reference: opened at once
  await item('Find references');
  await until(() => caretLine(r.host) === 1, 'the only reference');
  put(r.host, 'start');
  await item('Find references');
  await until(() => title(r.host) === 'References to start', 'none, listed');
  await click(button(r.host, 'Close References to start')!);
  assert.equal(r.host.querySelector('.file-nav'), null);
  await r.unmount();
});

test('⌘-click asks for the definition; a language server’s answer is what opens', async () => {
  const r = await open();
  view(r.host).posAtCoords = (() => A.indexOf('greet();')) as any;
  // clicked while a message is being written: the person is in the code from then on
  const message = document.body.appendChild(document.createElement('textarea'));
  message.focus();
  await act(async () => {
    view(r.host).contentDOM.dispatchEvent(
      new (window as any).MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, [isMac ? 'metaKey' : 'ctrlKey']: true }),
    );
  });
  await until(() => shown(r.host) === 'b.ts' && r.host.querySelector('.cm-content'), 'jumped');
  assert.equal(document.activeElement, view(r.host).contentDOM);
  message.remove();
  await r.unmount();
});

test('a slow search says Searching… and stops on Esc, its X, typing or another file; a late answer does nothing', async () => {
  let answer!: (v: unknown) => void;
  fx.textSearch = (_cwd, q) => (q ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ matches: [], truncated: false }));
  // no import names `greet`, so finding it takes the search
  disk['/repo/a.ts'] = SEARCHED;
  const r = await open();
  const stopped = () => calls.filter((c) => c[0] === 'text' && c[2] === '').length;
  const start = async () => {
    put(r.host, 'greet();');
    await f12(r.host);
    await until(() => r.host.textContent!.includes('Searching…'), 'searching');
  };
  await start();
  // an input method's own Escape is left to it
  await key(view(r.host).contentDOM, { key: 'Escape', isComposing: true });
  assert.equal(stopped(), 0);
  await key(view(r.host).contentDOM, { key: 'Escape' });
  assert.equal(r.host.textContent!.includes('Searching…'), false);
  assert.equal(stopped(), 1);
  await start();
  await click(button(r.host, 'Stop searching')!);
  assert.equal(stopped(), 2);
  assert.equal(document.activeElement, view(r.host).contentDOM, 'the button is gone, the keys go on');
  await start();
  await act(async () => view(r.host).dispatch({ changes: { from: 0, insert: ' ' } }));
  await until(() => !r.host.textContent!.includes('Searching…'), 'typing stops it');
  assert.equal(stopped(), 3);
  await start();
  act(() => openWorkspaceFile('/repo', '/repo/b.ts'));
  await until(() => shown(r.host) === 'b.ts', 'switched');
  assert.equal(stopped(), 4);
  await act(async () => answer({ matches: [{ path: 'b.ts' }], truncated: false }));
  await settle(act);
  assert.equal(r.host.querySelector('.file-nav'), null);
  assert.equal(folderNav('/repo').back.length, 0);
  await r.unmount();
});

test('a search that fails is said once; one another view replaced is not', async () => {
  // no import names `greet`, so finding it takes the search
  disk['/repo/a.ts'] = SEARCHED;
  const r = await open();
  const ask = async (error: string) => {
    fx.textSearch = async () => {
      throw new Error(error);
    };
    put(r.host, 'greet();');
    await f12(r.host);
    await settle(act);
  };
  await ask('Text search was replaced by a newer one');
  assert.equal(getState().toasts.length, 0);
  await ask('Text search failed (exit 2)');
  await until(() => getState().toasts.some((t: any) => /Couldn't search/.test(t.text)), 'said');
  await r.unmount();
});

test('a preview of its own opens the target as a tab; a draft of the target is what is read', async () => {
  setFileDraft('/repo/b.ts', B, `\n${B}`);
  const r = await preview('/repo/a.ts');
  await until(() => r.host.querySelector('.cm-content'), 'editor');
  put(r.host, 'greet();');
  await f12(r.host);
  await until(() => getState().paneTabs.some((t: any) => t.path === '/repo/b.ts'), 'a tab');
  assert.equal(folderNav('/repo').pending!.line, 2);
  await r.unmount();
});

test('a language server’s definition is what opens; a click without the modifier or off the text asks nothing', async () => {
  const { trustServer } = await import('../src/components/panels/files/serverTrust.ts');
  trustServer('/repo', 'typescript');
  fx.lspOpen = async () => ({ ok: true, id: 'nav-1', server: 'typescript', languageId: 'typescript' });
  disk['/repo/c.ts'] = '\n\nexport const greet = 1;\n';
  lspServer.definition = { uri: 'file:///repo/c.ts', range: { start: { line: 2, character: 13 }, end: { line: 2, character: 18 } } };
  const r = await open();
  await until(() => lspServer.received.some((m) => m.method === 'textDocument/didOpen'), 'the server has the file');
  await settle(act);
  const press = (init: object) =>
    act(async () => {
      view(r.host).contentDOM.dispatchEvent(new (window as any).MouseEvent('mousedown', { bubbles: true, cancelable: true, ...init }));
    });
  const mod = { [isMac ? 'metaKey' : 'ctrlKey']: true };
  view(r.host).posAtCoords = (() => null) as any;
  await press({ button: 0, ...mod });
  await press({ button: 0 });
  await press({ button: 2, ...mod });
  assert.equal(r.host.textContent!.includes('Searching'), false);
  put(r.host, 'greet();');
  await f12(r.host);
  await until(() => shown(r.host) === 'c.ts' && caretLine(r.host) === 3, 'at the server’s place');
  await r.unmount();
});

test('a file outside the folder searches its repository, else its own folder; no folder is no harm', async () => {
  disk['/out/x/a.ts'] = 'greet();\n';
  const searched = () => calls.filter((c) => c[0] === 'text' && c[2] !== '').at(-1)![1];
  for (const [repo, expected, cwd] of [
    ['/out', '/out', '/repo'],
    [null, '/out/x', ''],
  ] as const) {
    fake.roots = repo ? { '/out/x': repo } : {};
    const r = await preview('/out/x/a.ts', { cwd });
    await until(() => r.host.querySelector('.cm-content'), 'editor');
    put(r.host, 'greet');
    await f12(r.host);
    await until(() => calls.some((c) => c[0] === 'text' && c[1] === expected), expected);
    assert.equal(searched(), expected);
    await r.unmount();
    resetFileNav();
  }
});

test('nothing at the caret says so; a lookup stopped while finding the folder or failing late stays silent', async () => {
  disk['/out/a.ts'] = 'greet();\n\n';
  let release!: () => void;
  (native.git as any).info = () => new Promise((resolve) => (release = () => resolve(null)));
  const out = await preview('/out/a.ts');
  await until(() => out.host.querySelector('.cm-content'), 'editor');
  put(out.host, 'greet');
  await f12(out.host);
  await key(view(out.host).contentDOM, { key: 'Escape' });
  await act(async () => release());
  assert.equal(calls.filter((c) => c[0] === 'text').length, 0);
  await out.unmount();
  (native.git as any).info = async (dir: string) => (fake.roots[dir] ? { root: fake.roots[dir] } : null);

  let fail!: (e: Error) => void;
  fx.textSearch = (_cwd, q) => (q ? new Promise((_r, reject) => (fail = reject)) : Promise.resolve({ matches: [], truncated: false }));
  disk['/repo/a.ts'] = 'greet();\n\n';
  const r = await open();
  put(r.host, 'greet');
  await f12(r.host);
  await until(() => fail, 'searching');
  await key(view(r.host).contentDOM, { key: 'Escape' });
  await act(async () => fail(new Error('boom')));
  assert.equal(getState().toasts.length, 0);
  act(() => view(r.host).dispatch({ selection: { anchor: view(r.host).state.doc.length } }));
  await f12(r.host);
  await until(() => r.host.textContent!.includes('No definition found'), 'nothing there');
  await r.unmount();
});

test('F12 twice before the search answers: only the second ask jumps', async () => {
  const answers: ((v: unknown) => void)[] = [];
  fx.textSearch = (_cwd, q) => (q ? new Promise((resolve) => answers.push(resolve)) : Promise.resolve({ matches: [], truncated: false }));
  // no import names `greet`, so finding it takes the search
  disk['/repo/a.ts'] = SEARCHED;
  const r = await open();
  put(r.host, 'greet();');
  await f12(r.host);
  await until(() => answers.length === 1, 'first ask');
  await f12(r.host);
  await until(() => answers.length === 2, 'second ask');
  await act(async () => answers[0]({ matches: [{ path: 'b.ts' }], truncated: false }));
  await settle(act);
  assert.equal(shown(r.host), 'a.ts');
  await act(async () => answers[1]({ matches: [{ path: 'b.ts' }], truncated: false }));
  await until(() => shown(r.host) === 'b.ts', 'jumped once');
  assert.equal(folderNav('/repo').back.length, 1);
  await r.unmount();
});
