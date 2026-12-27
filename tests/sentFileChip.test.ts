// A sent message's file chip and a queued row read a pasted text as the composer's chip does ("Pasted text · 40 KB"), open the same preview, and show just "Pasted text" when the size cannot be read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement as h } from 'react';
import { mount } from './support/composer-kit.ts';
import { mockSource } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';
import { native } from '../src/lib/native.ts';
import { queuedLabel } from '../src/lib/queued.ts';

const opened: string[] = [];
const files: Record<string, string | null | Error> = {};
mockSource('src/session/open.ts', { openMessageLink: (p: string) => opened.push(p), openFile() {}, openMessagePath() {}, openPath() {} });
installNativeStub({
  fs: {
    readText: async (p: string) => {
      const v = files[p];
      if (v instanceof Error) throw v;
      return v ?? null;
    },
  },
});
const { SentFileChip } = await import('../src/components/thread/view/SentFileChip.tsx');
const text = (host: HTMLElement) => host.querySelector('a')!.textContent;

test('a pasted text chip shows its size, opens its preview, and an ordinary file keeps its name', async () => {
  files['/d/1/pasted-text.txt'] = 'x'.repeat(40 * 1024);
  const m = await mount(h(SentFileChip, { file: { name: 'pasted-text.txt', path: '/d/1/pasted-text.txt' } }));
  try {
    await act(async () => {});
    assert.equal(text(m.host), 'Pasted text · 40 KB');
    await act(async () => m.host.querySelector('a')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })));
    assert.deepEqual(opened, ['/d/1/pasted-text.txt']);
    // read once: a second row of the same file asks nothing again
    delete files['/d/1/pasted-text.txt'];
    await m.render(h(SentFileChip, { file: { name: 'pasted-text.txt', path: '/d/1/pasted-text.txt' } }));
    assert.equal(text(m.host), 'Pasted text · 40 KB');
    await m.render(h(SentFileChip, { file: { name: 'notes.txt', path: '/p/notes.txt' } }));
    assert.equal(text(m.host), 'notes.txt');
  } finally {
    await m.unmount();
  }
});

test('an old message whose file cannot be read, or reads nothing, says "Pasted text" alone', async () => {
  files['/d/2/pasted-text-2.txt'] = new Error('gone');
  const m = await mount(h(SentFileChip, { file: { name: 'pasted-text-2.txt', path: '/d/2/pasted-text-2.txt' } }));
  try {
    await act(async () => {});
    assert.equal(text(m.host), 'Pasted text 2');
    files['/d/3/pasted-text.txt'] = null;
    await m.render(h(SentFileChip, { file: { name: 'pasted-text.txt', path: '/d/3/pasted-text.txt' } }));
    await act(async () => {});
    assert.equal(text(m.host), 'Pasted text');
  } finally {
    await m.unmount();
  }
});

test('a message on a machine names its file without a path: the chip says it and opens nothing', async () => {
  const m = await mount(h(SentFileChip, { file: { name: 'pasted-text.txt' } }));
  try {
    await act(async () => {});
    assert.equal(m.host.querySelector('a'), null);
    assert.equal(m.host.querySelector('.mention-chip.file')!.textContent, 'Pasted text');
  } finally {
    await m.unmount();
  }
});

test('a chip left before its size arrived does not take the late answer', async () => {
  let release: (v: string) => void = () => {};
  (native as any).fs.readText = () => new Promise<string>((r) => (release = r));
  const m = await mount(h(SentFileChip, { file: { name: 'pasted-text.txt', path: '/d/4/pasted-text.txt' } }));
  await m.unmount();
  release('late');
  await new Promise((r) => setImmediate(r));
});

test('a queued row that is only a pasted text reads as the chip does', () => {
  const q = {
    id: 'q',
    text: '',
    attachments: [{ kind: 'file', path: '/a', name: 'pasted-text.txt', bytes: 40 * 1024 }],
    opts: {},
    origin: null,
    queuedAt: 0,
  };
  assert.equal(queuedLabel(q as any), 'Pasted text · 40 KB');
});
