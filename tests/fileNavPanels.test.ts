// A file view's outline, history and machine files (files/useFileNav.tsx, remoteOutline.tsx) as a person uses them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  B,
  act,
  button,
  caretLine,
  click,
  copied,
  createElement,
  disk,
  fake,
  fx,
  getState,
  item,
  key,
  native,
  open,
  openWorkspaceFile,
  preview,
  put,
  RemoteFilePreview,
  render,
  rows,
  setState,
  settle,
  shown,
  until,
  view,
} from './support/file-nav-kit.ts';

test('the outline: ⌃⇧O, a filter, a pick, the current symbol, fresh after an edit, and only for languages with symbols', async () => {
  const r = await open('/repo/b.ts');
  const chord = () => key(r.host.querySelector('.file-view')!, { key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true });
  put(r.host, 'open');
  await chord();
  await until(() => rows(r.host).length === 3, 'outline');
  assert.deepEqual(rows(r.host), ['fgreet', 'CBox', 'mopen']);
  assert.equal(r.host.querySelector('.file-nav [aria-current="true"]')!.textContent, 'mopen');
  const filter = r.host.querySelector<HTMLInputElement>('[aria-label="Filter symbols"]')!;
  const set = Object.getOwnPropertyDescriptor((window as any).HTMLInputElement.prototype, 'value')!.set!;
  const typeFilter = (value: string) =>
    act(async () => {
      set.call(filter, value);
      filter.dispatchEvent(new (window as any).Event('input', { bubbles: true }));
    });
  await typeFilter('zzz');
  assert.match(r.host.querySelector('.file-nav-note')!.textContent!, /No matching symbols/);
  await typeFilter('bo');
  assert.deepEqual(rows(r.host), ['CBox']);
  await key(filter, { key: 'Enter' });
  await until(() => caretLine(r.host) === 3 && !r.host.querySelector('.file-nav'), 'picked');
  await chord();
  await until(() => rows(r.host).length === 3, 'again');
  await act(async () => view(r.host).dispatch({ changes: { from: 0, insert: 'function added() {}\n' } }));
  await until(() => rows(r.host)[0] === 'fadded', 'read again after the edit');
  await chord();
  assert.equal(r.host.querySelector('.file-nav'), null);
  await click(button(r.host, 'Outline')!);
  await until(() => rows(r.host).length > 0, 'by button');
  await click(button(r.host, 'Outline')!);
  disk['/repo/e.ts'] = '// nothing\n';
  act(() => openWorkspaceFile('/repo', '/repo/e.ts'));
  await until(() => shown(r.host) === 'e.ts' && button(r.host, 'Outline'), 'empty file');
  await click(button(r.host, 'Outline')!);
  await until(() => r.host.textContent!.includes('No symbols in this file'), 'none');
  disk['/repo/n.txt'] = 'x';
  act(() => openWorkspaceFile('/repo', '/repo/n.txt'));
  await until(() => shown(r.host) === 'n.txt' && r.host.querySelector('.cm-content'), 'text');
  assert.equal(button(r.host, 'Outline'), null);
  await chord();
  assert.equal(r.host.querySelector('.file-nav'), null);
  await r.unmount();
});

test('a rendered Markdown file switches to its source for a heading picked in the outline', async () => {
  disk['/repo/a.md'] = '# One\n\n## Two\n';
  const r = await preview('/repo/a.md');
  await click(button(r.host, 'Outline')!);
  await until(() => rows(r.host).length === 2, 'headings');
  await click(r.host.querySelectorAll('.file-nav-row')[1]);
  await until(() => r.host.querySelector('.cm-content') && caretLine(r.host) === 3, 'source at the heading');
  await r.unmount();
});

test('file history: rows, a commit opened in Changes or its id copied, none, and why there is none', async () => {
  const log = `\x1e${'a'.repeat(40)}\x1fAna\x1f${Math.floor(Date.now() / 1000) - 7200}\x1fKeep drafts\0\nsrc/a.ts\0`;
  let answer = { ok: true, code: 0, stdout: log, stderr: '' };
  fx.blame = async () => answer;
  fake.roots = { '/repo': '/repo' };
  setState(() => ({ threads: { t1: { cwd: '/repo' } } }) as any);
  const r = await preview('/repo/a.ts', { chatId: 't1' });
  const history = async () => {
    await click(r.host.querySelector('[title="File actions"]')!);
    await click([...r.host.querySelectorAll('button')].find((b) => b.textContent === 'File history')!);
  };
  await history();
  await until(() => rows(r.host).length === 1, 'listed');
  assert.match(rows(r.host)[0]!, /Keep drafts.*Ana.*2h {2}aaaaaaa/);
  await click(r.host.querySelector('.file-nav-row')!);
  await until(() => getState().diffPanel.scope === `commit:${'a'.repeat(40)}`, 'in Changes');
  assert.equal(getState().diffPanel.file, '/repo/src/a.ts');
  fake.roots = { '/repo': '/elsewhere' };
  setState(() => ({ threads: {} }));
  (native.git as any).info = async (dir: string) => (dir === '/repo' ? null : { root: dir });
  await click(r.host.querySelector('.file-nav-row')!);
  await until(() => copied.length === 1, 'copied');
  assert.ok(getState().toasts.some((t: any) => t.text === 'Copied commit id'));
  (native.git as any).info = async () => {
    throw new Error('no git');
  };
  await click(r.host.querySelector('.file-nav-row')!);
  await until(() => getState().toasts.some((t: any) => /Couldn't open the commit/.test(t.text)), 'said');
  (native.git as any).info = async (dir: string) => (fake.roots[dir] ? { root: fake.roots[dir] } : null);
  const close = () => click(button(r.host, 'Close File history')!);
  await close();
  answer = { ok: true, code: 0, stdout: '', stderr: '' };
  await history();
  await until(() => r.host.textContent!.includes('No commits for this file yet.'), 'none');
  await close();
  answer = { ok: false, code: 128, stdout: '', stderr: 'fatal: not a git repository' };
  await history();
  await until(() => r.host.textContent!.includes('Not in a git repository'), 'why');
  await close();
  fx.blame = async () => {
    throw new Error('spawn failed');
  };
  await history();
  await until(() => r.host.textContent!.includes('spawn failed'), 'the failure');
  await r.unmount();
});

test('a machine file has the outline and nothing else; a pick marks its line', async () => {
  const { fakeNative } = await import('./support/ports/native.ts');
  (native as any).host = fakeNative().host;
  (native as any).host.fsRead = async () => ({ value: { kind: 'text', text: B, size: 9, truncated: false } });
  const r = await render(createElement(RemoteFilePreview, { machineId: 'm', path: '/srv/b.ts', line: 1 }));
  await until(() => button(r.host, 'Outline'), 'outline offered');
  await click(button(r.host, 'Outline')!);
  await until(() => rows(r.host).length === 3, 'listed');
  await click(r.host.querySelectorAll('.file-nav-row')[2]);
  await until(() => r.host.querySelector('.remote-file-hit')?.textContent === '  open() {}', 'marked');
  await click(button(r.host, 'Outline')!);
  await until(() => r.host.querySelector('.file-nav [aria-current="true"]'), 'current');
  await click(button(r.host, 'Close Outline')!);
  assert.equal(r.host.querySelector('.file-nav'), null);
  assert.equal(button(r.host, 'Previous place'), null);
  await r.unmount();
});

test('rendered Markdown: the outline closes without a caret, a jump and the way back show the source', async () => {
  disk['/repo/a.md'] = `# One\n${'\n'.repeat(20)}## Two\n`;
  const r = await preview('/repo/a.md');
  await click(button(r.host, 'Outline')!);
  await until(() => rows(r.host).length === 2, 'headings');
  const filter = r.host.querySelector('[aria-label="Filter symbols"]')!;
  await key(filter, { key: 'Enter', isComposing: true });
  assert.equal(rows(r.host).length, 2);
  await key(filter, { key: 'Escape' });
  assert.equal(r.host.querySelector('.file-nav'), null);
  assert.equal(document.activeElement, r.host.querySelector('.file-view'), 'no code to go back to: the view hears its keys');
  await click(button(r.host, 'Outline')!);
  await until(() => rows(r.host).length === 2, 'headings');
  await click(r.host.querySelectorAll('.file-nav-row')[1]);
  await until(() => r.host.querySelector('.cm-content') && caretLine(r.host) === 22, 'source');
  const rendered = () => click([...r.host.querySelectorAll('button')].find((b) => b.textContent === 'View rendered')!);
  await rendered();
  await click(button(r.host, 'Previous place')!);
  await until(() => r.host.querySelector('.cm-content') && caretLine(r.host) === 1, 'back in the source');
  await r.unmount();
});

test('the outline closed while its symbols are read shows nothing; history of a pane with no chat opens by its folder', async (t) => {
  fx.blame = async () => ({ ok: true, code: 0, stdout: `\x1e${'b'.repeat(40)}\x1fAna\x1f1\x1fOld\0\na.ts\0`, stderr: '' });
  fake.roots = { '/repo': '/repo' };
  const r = await preview('/repo/a.ts');
  await until(() => button(r.host, 'Outline'), 'offered');
  const outline = button(r.host, 'Outline')!;
  // closed after the parse began and before it answered
  t.mock.timers.enable({ apis: ['setTimeout'] });
  act(() => outline.click());
  act(() => t.mock.timers.tick(0));
  act(() => outline.click());
  t.mock.timers.reset();
  await settle(act);
  assert.equal(r.host.querySelector('.file-nav'), null);
  await item(r.host, 'File history');
  await until(() => rows(r.host).length === 1, 'listed');
  await click(r.host.querySelector('.file-nav-row')!);
  await until(() => getState().diffPanel.scope === `commit:${'b'.repeat(40)}`, 'in Changes');
  await r.unmount();
});

test('a machine file with nothing to outline says so', async () => {
  const { fakeNative } = await import('./support/ports/native.ts');
  (native as any).host = fakeNative().host;
  (native as any).host.fsRead = async () => ({ value: { kind: 'text', text: '// x\n', size: 5, truncated: false } });
  const r = await render(createElement(RemoteFilePreview, { machineId: 'm', path: '/srv/empty.ts' }));
  await until(() => button(r.host, 'Outline'), 'offered');
  await click(button(r.host, 'Outline')!);
  await until(() => r.host.textContent!.includes('No symbols in this file'), 'none');
  await r.unmount();
});
