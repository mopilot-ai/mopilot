// Composer drafts reach main: typed text after a pause in its own store, audio at once in the audio store, previews rebuilt on restore.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { installNativeStub } from './support/ports/native.ts';

const sent: [string, string, any][] = [];
let failNext: Error | null = null;
const images: Record<string, string | null | Error> = {};
const write = (store: string) => async (key: string, d: any) => {
  sent.push([store, key, d]);
  if (failNext) throw failNext;
};
installNativeStub({
  speech: { draft: write('audio'), textDraft: write('text') },
  fs: {
    readImageDataUrl: async (p: string) => {
      const v = images[p];
      if (v instanceof Error) throw v;
      return v ?? null;
    },
  },
});
const { saveDraft, flushDrafts, keepTextDrafts, savedForm, withPreview, restorePreviews, DRAFT_SAVE_MS } = await import(
  '../src/store/draftSave.ts'
);

const text = (t: string, extra: any = {}) => ({ text: t, attachments: [] as any[], ...extra });
const audio = { kind: 'audio', path: '/a.wav', name: 'a' } as any;
const settle = () => new Promise((r) => setImmediate(r));
const timers = (t: any) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
};

beforeEach(() => {
  sent.length = 0;
  failNext = null;
  keepTextDrafts(true);
  for (const k of Object.keys(images)) delete images[k];
});

test('typing is saved once after a pause, with only the last text, to the composer store', async (t) => {
  timers(t);
  saveDraft('chat', text('h'), undefined, () => {});
  saveDraft('chat', text('hi'), text('h'), () => {});
  assert.equal(sent.length, 0);
  mock.timers.tick(DRAFT_SAVE_MS);
  await settle();
  assert.deepEqual(sent, [['text', 'chat', text('hi')]]);
});

test('a draft gaining audio goes to the audio store at once and leaves the composer store; losing it comes back', async (t) => {
  timers(t);
  saveDraft('chat', text('typed'), undefined, () => {});
  saveDraft('chat', { text: 'typed', attachments: [audio] }, text('typed'), () => {});
  await settle();
  assert.deepEqual(sent, [
    ['audio', 'chat', { text: 'typed', attachments: [audio] }],
    ['text', 'chat', { text: '', attachments: [] }],
  ]);
  saveDraft('chat', text('typed'), { text: 'typed', attachments: [audio] }, () => {});
  await settle();
  assert.deepEqual(sent.slice(2), [
    ['audio', 'chat', text('typed')],
    ['text', 'chat', text('typed')],
  ]);
  mock.timers.tick(DRAFT_SAVE_MS);
  await settle();
  assert.equal(sent.length, 4, 'the replaced wait never fires');
});

test('clearing a draft (as sending does) is saved at once, so a quick quit cannot bring the sent text back', async (t) => {
  timers(t);
  saveDraft('chat', text('about to send'), undefined, () => {});
  saveDraft('chat', text('  '), text('about to send'), () => {});
  await settle();
  assert.deepEqual(sent, [['text', 'chat', text('  ')]]);
  mock.timers.tick(DRAFT_SAVE_MS);
  await settle();
  assert.equal(sent.length, 1);
});

test('a goal-only draft is kept, not treated as cleared', async (t) => {
  timers(t);
  saveDraft('chat', text('', { goal: true }), undefined, () => {});
  await settle();
  assert.equal(sent.length, 0, 'it waits for the pause like typing');
  mock.timers.tick(DRAFT_SAVE_MS);
  await settle();
  assert.deepEqual(sent, [['text', 'chat', text('', { goal: true })]]);
});

test('Quick Chat keeps no typed drafts, but its audio still goes to the audio store', async (t) => {
  timers(t);
  keepTextDrafts(false);
  saveDraft('home', text('quick'), undefined, () => {});
  saveDraft('home', text(''), text('quick'), () => {});
  mock.timers.tick(DRAFT_SAVE_MS);
  await settle();
  assert.equal(sent.length, 0);
  saveDraft('home', { text: '', attachments: [audio] }, undefined, () => {});
  await settle();
  assert.deepEqual(
    sent.map(([store]) => store),
    ['audio'],
  );
  saveDraft('wait', text('x'), undefined, () => {});
  keepTextDrafts(true);
  flushDrafts();
  await settle();
  assert.equal(sent.length, 1, 'nothing was waiting');
});

test('leaving the page writes every waiting draft at once', async (t) => {
  timers(t);
  saveDraft('a', text('one'), undefined, () => {});
  saveDraft('b', text('two'), undefined, () => {});
  flushDrafts();
  await settle();
  assert.deepEqual(
    sent.map(([, k]) => k),
    ['a', 'b'],
  );
  mock.timers.tick(DRAFT_SAVE_MS);
  await settle();
  assert.equal(sent.length, 2);
});

test('a failure is reported once until a save succeeds again', async () => {
  const failures: unknown[] = [];
  failNext = new Error('disk full');
  saveDraft('c', text(''), text('x'), (e) => failures.push(e));
  saveDraft('c', text(' '), text('x'), (e) => failures.push(e));
  await settle();
  assert.equal(failures.length, 1);
  failNext = null;
  saveDraft('c', text(''), text('y'), (e) => failures.push(e));
  await settle();
  failNext = new Error('disk full');
  saveDraft('c', text(''), text('z'), (e) => failures.push(e));
  await settle();
  assert.equal(failures.length, 2);
});

test('inline image previews are not stored; other previews are', () => {
  const d = {
    text: '',
    attachments: [
      { kind: 'image', path: '/p.png', name: 'p', previewUrl: 'data:image/png;base64,AAAA' },
      { kind: 'image', path: '/q.png', name: 'q', previewUrl: 'file:///q.png' },
      { kind: 'file', path: '/r.txt', name: 'r' },
    ],
  } as any;
  assert.deepEqual(savedForm(d).attachments, [
    { kind: 'image', path: '/p.png', name: 'p' },
    { kind: 'image', path: '/q.png', name: 'q', previewUrl: 'file:///q.png' },
    { kind: 'file', path: '/r.txt', name: 'r' },
  ]);
});

test('restore rebuilds previews from files and drops images that cannot be read', async () => {
  images['/here.png'] = 'data:here';
  images['/broken.png'] = new Error('unreadable');
  const drafts: Record<string, any> = {
    one: {
      text: 'keep',
      attachments: [
        { kind: 'image', path: '/here.png', name: 'h' },
        { kind: 'image', path: '/gone.png', name: 'g' },
        { kind: 'image', path: '/shown.png', name: 's', previewUrl: 'file:///shown.png' },
      ],
    },
    two: { text: '', attachments: [{ kind: 'image', path: '/broken.png', name: 'b' }] },
  };
  let current = structuredClone(drafts);
  const gone: number[] = [];
  await restorePreviews(
    drafts,
    (key, path, url) => {
      current = { ...current, [key]: withPreview(current[key], path, url) };
    },
    (n) => gone.push(n),
  );
  assert.deepEqual(current.one.attachments, [
    { kind: 'image', path: '/here.png', name: 'h', previewUrl: 'data:here' },
    { kind: 'image', path: '/shown.png', name: 's', previewUrl: 'file:///shown.png' },
  ]);
  assert.deepEqual(current.two.attachments, []);
  assert.deepEqual(gone, [2]);
});

test('restore with every image readable says nothing is gone', async () => {
  images['/x.png'] = 'data:x';
  const gone: number[] = [];
  await restorePreviews(
    { k: { text: '', attachments: [{ kind: 'image', path: '/x.png', name: 'x' } as any] } },
    () => {},
    (n) => gone.push(n),
  );
  assert.deepEqual(gone, []);
});
