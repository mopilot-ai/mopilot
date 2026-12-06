// The composer's ↑/↓ history retirement (src/components/composer/useComposerHistory.ts): an in-flight picture recall
// that an edit, a send, a chat switch or unmount supersedes never lands, toasts, or replaces newer attachments.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, fire } from './support/composer-kit.ts';
import { mountComposer, reset, settle, store, fx, all } from './support/composer-setup.ts';
import { resetPromptHistory } from '../src/lib/promptHistory.ts';
import { installedNative } from '../src/lib/native.ts';

beforeEach(() => {
  reset();
  resetPromptHistory();
});
const W = window as any;
const label = () => $('.composer-history')?.textContent ?? null;
const prompt = (text: string) => ({ type: 'userMessage', id: text, clientId: null, content: [{ type: 'text', text, text_elements: [] }] });
const PNG = 'data:image/png;base64,AAAA';
const previews = () => [...document.querySelectorAll('img')].map((i) => i.getAttribute('src'));

test('a chip the person removed before its pictures arrived stays removed', async () => {
  let release!: (p: string) => void;
  fx.saveTempImage = () => new Promise<string>((r) => (release = r));
  const content = [
    { type: 'image', url: PNG },
    { type: 'text', text: 'two things\n@/p/a.md' },
  ];
  store.set((s: any) => ({ runtime: { ...s.runtime, t1: { turns: [{ id: 'a', items: [{ type: 'userMessage', id: 'a', content }] }] } } }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    await fire($('.attachment-remove')!, new W.MouseEvent('click', { bubbles: true }));
    assert.equal(label(), null, 'an edited recalled prompt is no longer the recalled one');
    release('/tmp/sage-codex-attachments/late.png');
    await settle();
    assert.equal(document.querySelectorAll('.attachment').length, 0);
    assert.equal(all('toast').length, 0);
  } finally {
    await m.unmount();
  }
});

test('a step left before its previews were read saves none of its pictures', async () => {
  let read!: (p: string) => void;
  fx.readImageDataUrl = () => new Promise<string>((r) => (read = r));
  const content = [
    { type: 'text', text: 'left', text_elements: [] },
    { type: 'localImage', path: '/pics/slow.png' },
    { type: 'image', url: PNG },
  ];
  store.set((s: any) => ({
    runtime: {
      ...s.runtime,
      t1: {
        turns: [
          { id: 'a', items: [prompt('older')] },
          { id: 'b', items: [{ type: 'userMessage', id: 'b', content }] },
        ],
      },
    },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    await m.key('ArrowUp');
    assert.equal(m.text, 'older');
    read('data:slow');
    await settle();
    assert.equal(all('saveTemp').length, 0);
    assert.deepEqual(previews(), []);
  } finally {
    await m.unmount();
  }
});

test('a picture arriving after the person moved on never lands on another step', async () => {
  let release!: (p: string) => void;
  fx.saveTempImage = () => new Promise<string>((r) => (release = r));
  store.set((s: any) => ({
    runtime: {
      ...s.runtime,
      t1: {
        turns: [
          {
            id: 'a',
            items: [
              {
                type: 'userMessage',
                id: 'a',
                content: [
                  { type: 'image', url: PNG },
                  { type: 'text', text: 'slow' },
                ],
              },
            ],
          },
          { id: 'b', items: [{ type: 'userMessage', id: 'b', content: [{ type: 'text', text: 'plain' }] }] },
        ],
      },
    },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    await m.key('ArrowUp');
    assert.equal(m.text, 'slow');
    await m.key('ArrowDown');
    assert.equal(m.text, 'plain');
    release('/tmp/sage-codex-attachments/late.png');
    await settle();
    assert.deepEqual(previews(), []);
  } finally {
    await m.unmount();
  }
});

test('unmounting while pictures are recovering cancels later fetches, saves, and error toasts', async () => {
  let resolveHost!: (v: unknown) => void;
  const host = `host-image:${'d'.repeat(64)}`;
  const bridge = installedNative() as any;
  bridge.host = {
    picture: () => new Promise((r) => (resolveHost = r)),
    onAccess: () => () => undefined,
    access: async () => false,
  };
  store.set((s: any) => ({
    runtime: {
      ...s.runtime,
      t1: { turns: [{ id: 'a', items: [{ type: 'userMessage', id: 'a', content: [{ type: 'image', url: host }] }] }] },
    },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    await m.unmount();
    resolveHost({ picture: PNG });
    await settle();
    assert.equal(all('saveTemp').length, 0, 'unmounted step saves nothing');
    assert.equal(all('toast').length, 0, 'unmounted step never toasts');
  } finally {
    delete bridge.host;
  }
});

test('switching chats t1 -> t2 -> t1 ends the browse permanently and discards in-flight pictures', async () => {
  let release!: (p: string | null) => void;
  fx.saveTempImage = () => new Promise<string | null>((r) => (release = r));
  const content = [
    { type: 'image', url: PNG },
    { type: 'text', text: 'switch me\n@/p/a.md' },
  ];
  store.set((s: any) => ({
    runtime: { ...s.runtime, t1: { turns: [{ id: 'a', items: [{ type: 'userMessage', id: 'a', content }] }] } },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    assert.equal(label(), 'History 1/1');
    await m.rerender({ threadId: 't2' });
    await settle();
    await m.rerender({ threadId: 't1' });
    await settle();
    assert.equal(label(), null, 'returning to t1 must not resurrect the ended browse');
    release(null);
    await settle();
    assert.equal(all('toast').length, 0, 'stale failure from before chat switch must not toast');
    assert.equal(document.querySelectorAll('.attachment').length, 1, 'draft keeps only its saved file chip');
  } finally {
    await m.unmount();
  }
});

test('editing recalled text without changing attachments cancels in-flight pictures', async () => {
  let release!: (p: string) => void;
  fx.saveTempImage = () => new Promise<string>((r) => (release = r));
  const content = [
    { type: 'image', url: PNG },
    { type: 'text', text: 'original' },
  ];
  store.set((s: any) => ({
    runtime: { ...s.runtime, t1: { turns: [{ id: 'a', items: [{ type: 'userMessage', id: 'a', content }] }] } },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    await m.type('original edited');
    assert.equal(label(), null);
    release('/tmp/sage-codex-attachments/late.png');
    await settle();
    assert.equal(document.querySelectorAll('.attachment').length, 0, 'late picture never lands on edited text');
    assert.equal(all('toast').length, 0);
  } finally {
    await m.unmount();
  }
});

test('retiring a multi-picture step stops later saves and skips preview reads after recoverPictures', async () => {
  const saves: ((p: string) => void)[] = [];
  let previewCalls = 0;
  fx.saveTempImage = () => new Promise<string>((r) => saves.push(r));
  fx.readImageDataUrl = () => {
    previewCalls++;
    return 'data:preview';
  };
  const h1 = `host-image:${'1'.repeat(64)}`;
  const h2 = `host-image:${'2'.repeat(64)}`;
  const bridge = installedNative() as any;
  bridge.host = {
    picture: async () => ({ picture: PNG }),
    onAccess: () => () => undefined,
    access: async () => false,
  };
  store.set((s: any) => ({
    runtime: {
      ...s.runtime,
      t1: {
        turns: [
          { id: 'a', items: [prompt('older')] },
          {
            id: 'b',
            items: [
              {
                type: 'userMessage',
                id: 'b',
                content: [
                  { type: 'image', url: h1 },
                  { type: 'image', url: h2 },
                ],
              },
            ],
          },
        ],
      },
    },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    await settle();
    assert.equal(saves.length, 1);
    await m.key('ArrowUp');
    assert.equal(m.text, 'older');
    saves[0]('/tmp/sage-codex-attachments/p1.png');
    await settle();
    assert.equal(saves.length, 1, 'second picture is never saved after retirement');
    assert.equal(previewCalls, 0, 'retired step reads no saved preview');
  } finally {
    delete bridge.host;
    await m.unmount();
  }
});

test('a blocked attachment target refuses disallowed kinds with one toast per step and keeps allowed kinds', async () => {
  fx.attachmentTarget = { why: 'Waiting for machine.', read: () => ({ key: 'remote', pending: true, blocked: false }) };
  const content = [
    { type: 'text', text: 'mixed', text_elements: [] },
    { type: 'localImage', path: '/pics/allowed.png' },
    { type: 'mention', name: 'one.md', path: '/p/one.md' },
    { type: 'mention', name: 'two.md', path: '/p/two.md' },
  ];
  store.set((s: any) => ({
    runtime: { ...s.runtime, t1: { turns: [{ id: 'a', items: [{ type: 'userMessage', id: 'a', content }] }] } },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    await settle();
    assert.equal(m.text, 'mixed');
    assert.deepEqual(previews(), ['data:/pics/allowed.png']);
    assert.equal(document.querySelectorAll('.attachment').length, 1);
    assert.equal(all('toast').length, 1, 'two refused files produce one toast');
  } finally {
    await m.unmount();
  }
});

test('sending or attaching in the same tick as picture recovery never leaks a late picture, drops the new chip, or toasts', async () => {
  let release!: (p: string | null) => void;
  fx.saveTempImage = () => new Promise<string | null>((r) => (release = r));
  const content = [
    { type: 'image', url: PNG },
    { type: 'text', text: 'race me' },
  ];
  store.set((s: any) => ({
    runtime: { ...s.runtime, t1: { turns: [{ id: 'a', items: [{ type: 'userMessage', id: 'a', content }] }] } },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    // send() clears the box and retires history synchronously before React commits, so a same-tick failure never toasts
    await m.key('ArrowUp');
    const enter = m.key('Enter');
    release(null);
    await enter;
    await settle();
    assert.equal(document.querySelectorAll('.attachment').length, 0);
    assert.equal(all('toast').length, 0);

    // a concurrent pasted file queued before React commits is never overwritten by a same-tick complete() resolution
    fx.paths['new.md'] = '/p/new.md';
    await m.key('ArrowUp');
    const data = new W.DataTransfer();
    data.items.add(new W.File(['x'], 'new.md', { type: 'text/plain' }));
    m.editor().dispatchEvent(new W.ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    release('/tmp/sage-codex-attachments/late.png');
    await settle();
    const names = [...document.querySelectorAll('.attachment-name')].map((el) => el.textContent);
    assert.deepEqual(names, ['new.md'], 'concurrent pasted file survives and late picture does not replace it');
  } finally {
    await m.unmount();
  }
});

test('concurrent DefaultLane async image paste and text-only composer-insert retire recovery before toasting or committing', async () => {
  let releaseSave!: (p: string | null) => void;
  let releasePreview!: (d: string) => void;
  fx.saveTempImage = () => new Promise<string | null>((r) => (releaseSave = r));
  fx.readImageDataUrl = () => new Promise<string>((r) => (releasePreview = r));
  fx.paths['pic.png'] = '/p/pic.png';
  const content = [
    { type: 'image', url: PNG },
    { type: 'text', text: 'race me' },
  ];
  store.set((s: any) => ({
    route: { name: 'thread', id: 't1' },
    runtime: { ...s.runtime, t1: { turns: [{ id: 'a', items: [{ type: 'userMessage', id: 'a', content }] }] } },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    // Defect 1: async image paste resolves on DefaultLane in the same tick as complete() failing -> 0 stale error toasts
    await m.key('ArrowUp');
    const data = new W.DataTransfer();
    data.items.add(new W.File(['x'], 'pic.png', { type: 'image/png' }));
    m.editor().dispatchEvent(new W.ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    releasePreview('data:image/png;base64,NEW');
    releaseSave(null);
    await settle();
    assert.deepEqual(previews(), ['data:image/png;base64,NEW']);
    assert.equal(all('toast').length, 0, 'superseded recovery failure must not toast after concurrent image paste');

    // Reset box and test Defect 2: untargeted string composer-insert (DefaultLane, no flushSync) + complete() succeeding
    await m.type('');
    await fire($('.attachment-remove')!, new W.MouseEvent('click', { bubbles: true }));
    await m.key('ArrowUp');
    window.dispatchEvent(new W.CustomEvent('composer-insert', { detail: 'inserted prompt' }));
    releaseSave('/tmp/sage-codex-attachments/late.png');
    await settle();
    assert.equal(m.text, 'race me\ninserted prompt');
    assert.equal(document.querySelectorAll('.attachment').length, 0, 'late picture must not leak onto DefaultLane-edited text');
    assert.equal(all('toast').length, 0);
  } finally {
    await m.unmount();
  }
});

test('retiring a host-image step while its saved preview is reading skips admitAll', async () => {
  let resolvePreview!: (v: string) => void;
  let readCalls = 0;
  fx.attachmentTarget = {
    why: null,
    read: () => {
      readCalls++;
      return { key: 'local', blocked: false };
    },
  };
  fx.saveTempImage = () => '/tmp/sage-codex-attachments/host-saved.png';
  fx.readImageDataUrl = () => new Promise<string>((r) => (resolvePreview = r));
  const host = `host-image:${'e'.repeat(64)}`;
  const bridge = installedNative() as any;
  bridge.host = {
    picture: async () => ({ picture: PNG }),
    onAccess: () => () => undefined,
    access: async () => false,
  };
  store.set((s: any) => ({
    runtime: {
      ...s.runtime,
      t1: { turns: [{ id: 'a', items: [{ type: 'userMessage', id: 'a', content: [{ type: 'image', url: host }] }] }] },
    },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    await settle();
    assert.equal(typeof resolvePreview, 'function', 'preview read for saved host picture started');
    const before = readCalls;
    await m.unmount();
    resolvePreview('data:image/png;base64,PREVIEW');
    await settle();
    assert.equal(readCalls, before, 'admitAll is never called after retirement during saved preview read');
  } finally {
    delete bridge.host;
  }
});
