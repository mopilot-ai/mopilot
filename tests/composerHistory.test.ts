// ↑/↓ prompt history in the composer (src/components/composer/useComposerHistory.ts): recall, the "History n/N" line,
// prompts read from the chat's transcript after a remount, and no history carried into another chat.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, fire } from './support/composer-kit.ts';
import { mountComposer, reset, settle, store, fx, last, all } from './support/composer-setup.ts';
import { resetPromptHistory } from '../src/lib/promptHistory.ts';
import { rememberSentImages } from '../src/lib/sentImages.ts';
import { installedNative } from '../src/lib/native.ts';

beforeEach(() => {
  reset();
  resetPromptHistory();
});
const W = window as any;
const label = () => $('.composer-history')?.textContent ?? null;
const prompt = (text: string) => ({ type: 'userMessage', id: text, clientId: null, content: [{ type: 'text', text, text_elements: [] }] });
const withTranscript = (id: string, ...texts: string[]) =>
  store.set((s: any) => ({ runtime: { ...s.runtime, [id]: { turns: texts.map((t) => ({ id: `turn-${t}`, items: [prompt(t)] })) } } }));

test('history: ↑ on an empty box recalls earlier messages, ↓ steps forward, editing stops it', async () => {
  const m = await mountComposer({ threadId: 't1' });
  try {
    for (const t of ['one', 'two']) {
      await m.type(t);
      await m.key('Enter');
      await settle();
    }
    assert.equal(label(), null);
    assert.equal(await m.key('ArrowUp'), true);
    assert.equal(m.text, 'two');
    assert.equal(label(), 'History 2/2');
    await m.key('ArrowUp');
    assert.equal(m.text, 'one');
    assert.equal(label(), 'History 1/2');
    assert.equal(await m.key('ArrowUp'), false, 'no older message');
    await m.key('ArrowDown');
    assert.equal(m.text, 'two');
    await m.key('ArrowDown');
    assert.equal(m.text, '');
    assert.equal(label(), null);
    assert.equal(await m.key('ArrowDown'), false);
    await m.key('ArrowUp');
    await m.type('two edited');
    assert.equal(label(), null, 'an edited prompt is no longer a recalled one');
    assert.equal(await m.key('ArrowUp'), false);
    assert.equal(await m.key('ArrowDown'), false);
  } finally {
    await m.unmount();
  }
});

test("an opened chat recalls its transcript's prompts, after a remount too", async () => {
  withTranscript('t1', 'first', 'second');
  for (let i = 0; i < 2; i++) {
    const m = await mountComposer({ threadId: 't1' });
    try {
      await m.key('ArrowUp');
      assert.equal(m.text, 'second');
      assert.equal(label(), 'History 2/2');
      await m.key('ArrowUp');
      assert.equal(m.text, 'first');
      assert.equal(label(), 'History 1/2');
      // back to an empty box, so no recalled prompt is kept as the draft
      await m.key('ArrowDown');
      await m.key('ArrowDown');
      assert.equal(m.text, '');
    } finally {
      await m.unmount();
    }
  }
});

test("another chat steps through its own prompts, never the last chat's", async () => {
  withTranscript('t1', 'in one');
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    assert.equal(m.text, 'in one');
    await m.rerender({ threadId: 't2' });
    assert.equal(label(), null);
    assert.equal(await m.key('ArrowUp'), false, 't2 has no prompts');
    withTranscript('t2', 'in two');
    await m.key('ArrowUp');
    assert.equal(m.text, 'in two');
    assert.equal(label(), 'History 1/1');
  } finally {
    await m.unmount();
  }
});

test('a modified arrow is the caret’s, not the history’s', async () => {
  withTranscript('t1', 'kept');
  const m = await mountComposer({ threadId: 't1' });
  try {
    for (const mod of ['shiftKey', 'altKey', 'metaKey', 'ctrlKey']) assert.equal(await m.key('ArrowUp', { [mod]: true }), false);
    assert.equal(m.text, '');
  } finally {
    await m.unmount();
  }
});

test('history is not recalled over an attached skill', async () => {
  const m = await mountComposer({ threadId: null });
  try {
    await m.type('sent');
    await m.key('Enter');
    await settle();
    await fire(window, new W.CustomEvent('insert-skill', { detail: { name: 'ship', path: '/s/SKILL.md', displayName: 'Ship' } }));
    assert.equal(await m.key('ArrowUp'), false);
  } finally {
    await m.unmount();
  }
});

test('the new-chat composer steps through what was sent from any composer', async () => {
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.type('asked in a chat');
    await m.key('Enter');
    await settle();
    await m.rerender({ threadId: null });
    assert.equal(await m.key('ArrowUp'), true);
    assert.equal(m.text, 'asked in a chat');
    assert.equal(label(), 'History 1/1');
  } finally {
    await m.unmount();
  }
});

const PNG = 'data:image/png;base64,AAAA';
const previews = () => [...document.querySelectorAll('img')].map((i) => i.getAttribute('src'));
const sentAttachments = () => (last('send')?.[3] ?? []).map(({ kind, path, name }: any) => ({ kind, path, name }));

test("↑ brings back a prompt's pictures and files, as Claude Code's history does, and sends them again", async () => {
  fx.saveTempImage = (d: string) => (d === PNG ? '/tmp/sage-codex-attachments/back.png' : null);
  store.set((s: any) => ({
    runtime: {
      ...s.runtime,
      t1: {
        turns: [
          // Claude Code's transcript: the picture's bytes, and an attached file as the `@path` line after the text
          {
            id: 'a',
            items: [
              {
                type: 'userMessage',
                id: 'a',
                content: [
                  { type: 'image', url: PNG },
                  { type: 'text', text: 'look\n@/p/notes.md' },
                ],
              },
            ],
          },
          // a turn this app started (and Codex's): the picture's file and a file mention
          {
            id: 'b',
            items: [
              {
                type: 'userMessage',
                id: 'b',
                content: [
                  { type: 'text', text: 'again', text_elements: [] },
                  { type: 'localImage', path: '/pics/shot.png' },
                  { type: 'mention', name: 'b.txt', path: '/x/b.txt' },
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
    assert.equal(m.text, 'again');
    assert.deepEqual(previews(), ['data:/pics/shot.png'], "the picture file's preview is read");
    await m.key('ArrowUp');
    await settle();
    assert.equal(m.text, 'look');
    assert.equal(label(), 'History 1/2');
    assert.deepEqual(previews(), [PNG], 'the picture Claude Code kept is drawn from its bytes');
    assert.deepEqual(all('saveTemp').length, 1, 'and saved as a file once');
    await m.key('Enter');
    await settle();
    assert.equal(last('send')?.[2], 'look');
    assert.deepEqual(sentAttachments(), [
      { kind: 'file', path: '/p/notes.md', name: 'notes.md' },
      { kind: 'image', path: '/tmp/sage-codex-attachments/back.png', name: 'back.png' },
    ]);
  } finally {
    await m.unmount();
  }
});

test("↑ over something attached is the caret's; a picture that can't be saved is said, the rest stay", async () => {
  fx.saveTempImage = () => null;
  const own = { kind: 'file', path: '/draft/own.md', name: 'own.md' };
  store.set((s: any) => ({
    drafts: { t1: { text: '', attachments: [own] } },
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
                  { type: 'text', text: 'pic\n@/p/a.md' },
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
    // a recalled prompt brings its own attachments: it never replaces, or piles onto, what the person attached
    assert.equal(await m.key('ArrowUp'), false);
    assert.equal(m.text, '');
    assert.equal(document.querySelectorAll('.attachment').length, 1);
  } finally {
    await m.unmount();
  }
  store.set({ drafts: {} });
  const n = await mountComposer({ threadId: 't1' });
  try {
    assert.equal(await n.key('ArrowUp'), true);
    await settle();
    assert.equal(n.text, 'pic');
    assert.match(String(last('toast')?.[1] ?? ''), /Couldn't bring back this prompt's pictures: a picture could not be saved/);
    await n.key('Enter');
    await settle();
    assert.deepEqual(sentAttachments(), [{ kind: 'file', path: '/p/a.md', name: 'a.md' }]);
  } finally {
    await n.unmount();
  }
});

test('sending a recalled prompt with no words ends the browse; ↓ past the newest empties the box', async () => {
  fx.saveTempImage = () => '/tmp/sage-codex-attachments/only.png';
  const only = { type: 'userMessage', id: 'only', content: [{ type: 'image', url: PNG }] };
  store.set((s: any) => ({
    runtime: {
      ...s.runtime,
      t1: {
        turns: [
          { id: 'a', items: [prompt('words')] },
          { id: 'b', items: [only] },
        ],
      },
    },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.key('ArrowUp');
    await settle();
    assert.equal(label(), 'History 2/2');
    assert.equal(document.querySelectorAll('.attachment').length, 1);
    await m.key('ArrowUp');
    assert.equal(m.text, 'words');
    assert.equal(document.querySelectorAll('.attachment').length, 0, "the older prompt's own attachments only");
    await m.key('ArrowDown');
    await settle();
    await m.key('ArrowDown');
    assert.equal(m.text, '');
    assert.equal(document.querySelectorAll('.attachment').length, 0);
    assert.equal(label(), null);
    await m.key('ArrowUp');
    await settle();
    await m.key('Enter');
    await settle();
    assert.deepEqual(sentAttachments(), [{ kind: 'image', path: '/tmp/sage-codex-attachments/only.png', name: 'only.png' }]);
    assert.equal(label(), null, 'the empty box after a send is not the recalled prompt');
    assert.equal(await m.key('ArrowDown'), false);
  } finally {
    await m.unmount();
  }
});

test("a machine's picture is read back from it; a file with no preview still comes back, and one this window drew keeps its picture", async () => {
  const host = `host-image:${'c'.repeat(64)}`;
  const asked: unknown[][] = [];
  fx.saveTempImage = () => '/tmp/sage-codex-attachments/machine.png';
  rememberSentImages([{ kind: 'image', path: '/pics/known.png', name: 'known.png', previewUrl: 'data:image/png;base64,KKKK' }]);
  const content = [
    { type: 'text', text: 'from the machine', text_elements: [] },
    { type: 'image', url: host },
    { type: 'localImage', path: '/pics/nopreview.png' },
    { type: 'localImage', path: '/pics/known.png' },
  ];
  store.set((s: any) => ({ runtime: { ...s.runtime, t1: { turns: [{ id: 'a', items: [{ type: 'userMessage', id: 'a', content }] }] } } }));
  const m = await mountComposer({ threadId: 't1' });
  // only the read of the machine's picture: the composer's own Host reads stay as the other tests have them
  const bridge = installedNative() as any;
  bridge.host = {
    picture: async (...a: unknown[]) => (asked.push(a), { picture: 'data:image/png;base64,BBBB' }),
    onAccess: () => () => undefined,
    access: async () => false,
  };
  try {
    await m.key('ArrowUp');
    await settle();
    assert.deepEqual(asked, [['t1', host]]);
    // the saved machine picture's preview is read from its file
    assert.deepEqual(previews(), ['data:image/png;base64,KKKK', 'data:/tmp/sage-codex-attachments/machine.png']);
    await m.key('Enter');
    await settle();
    assert.deepEqual(
      sentAttachments().map((a: any) => a.path),
      ['/pics/nopreview.png', '/pics/known.png', '/tmp/sage-codex-attachments/machine.png'],
    );
  } finally {
    delete bridge.host;
    await m.unmount();
  }
});

test('the new-chat composer brings back the pictures a chat sent, previews read again', async () => {
  store.set({ drafts: { t1: { text: '', attachments: [{ kind: 'image', path: '/pics/sent.png', name: 'sent.png' }] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await m.type('with a picture');
    await m.key('Enter');
    await settle();
    await m.rerender({ threadId: null });
    await settle();
    await m.key('ArrowUp');
    await settle();
    assert.equal(m.text, 'with a picture');
    assert.deepEqual(previews(), ['data:/pics/sent.png']);
    assert.equal(all('saveTemp').length, 0, 'a picture file needs no saving');
  } finally {
    await m.unmount();
  }
});
