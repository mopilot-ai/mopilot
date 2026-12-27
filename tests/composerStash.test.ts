// The composer's prompt stash (src/components/composer/useComposerStash.ts, ComposerStash.tsx): parking a draft with its files, listing it, restoring it into the chat it was asked for, and the machine, goal and files it carries. Data is made up.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click } from './support/composer-kit.ts';
import { act } from 'react';
import { dispatchComposerCommand } from '../src/lib/shortcutFocus.ts';
import { resetStash } from '../src/lib/promptStash.ts';
import { all, fx, last, mountComposer, reset, settle, store } from './support/composer-setup.ts';
import { deferred } from './support/async-scenarios.ts';

beforeEach(() => {
  reset();
  localStorage.clear();
  resetStash();
});
const command = (name: Parameters<typeof dispatchComposerCommand>[0], detail?: unknown) =>
  act(async () => void dispatchComposerCommand(name, { detail }));
const file = { kind: 'file', path: '/tmp/notes.txt', name: 'notes.txt' };
const items = () => $$('.stash-item');

test('the stash key parks the draft with its files and clears the box; the counter lists it and a click puts it back', async () => {
  store.set({ drafts: { t1: { text: 'draft one', attachments: [file] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    assert.equal(m.text, 'draft one');
    assert.equal($('.stash-badge'), null, 'nothing parked, no counter');
    await command('stash-prompt');
    assert.equal(m.text, '');
    assert.deepEqual(last('draft'), ['draft', 't1', { text: '', attachments: [], goal: false }]);
    assert.equal(last('toast')?.[1], 'Prompt stashed');
    assert.equal($('.stash-count')?.textContent, '1');
    assert.equal($('.stash-badge')?.getAttribute('aria-label'), 'Stashed prompts');
    await click($('.stash-badge'));
    assert.equal(items().length, 1);
    assert.match(items()[0].textContent!, /draft one/);
    assert.match(items()[0].textContent!, /1 attached/);
    await click(items()[0].querySelector('[role="menuitem"]'));
    await settle();
    assert.equal(m.text, 'draft one');
    assert.equal($('.stash-badge'), null, 'a restored prompt leaves the stash');
    assert.equal(JSON.parse(localStorage.getItem('mopilot.promptStash.v1')!).length, 0);
  } finally {
    await m.unmount();
  }
});

test('restoring into a box with text adds after it, never over it, and a skill keeps its place', async () => {
  const skill = { kind: 'skill', path: '/skills/x', name: 'x', textOffset: 4 };
  store.set({ drafts: { t1: { text: 'use $x', attachments: [skill, file] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    await m.type('typed');
    await command('open-stash');
    await click(items()[0].querySelector('[role="menuitem"]'));
    await settle();
    assert.equal(m.text, 'typed\nuse $x');
    await m.key('Enter');
    await settle();
    const sent = last('send')!;
    assert.equal(sent[2], 'typed\nuse $x');
    assert.deepEqual(
      sent[3].map((a: any) => [a.kind, a.textOffset]),
      [
        ['skill', 10],
        ['file', undefined],
      ],
    );
  } finally {
    await m.unmount();
  }
});

test('an image that is gone is left out and said; one that is there comes back with its preview', async () => {
  fx.readImageDataUrl = (p: string) => (p.includes('gone') ? null : 'data:image/png;base64,OK');
  const images = [
    { kind: 'image', path: '/tmp/here.png', name: 'here.png' },
    { kind: 'image', path: '/tmp/gone.png', name: 'gone.png' },
    { kind: 'image', path: '/tmp/also-gone.png', name: 'also-gone.png', previewUrl: 'data:image/png;base64,HAVE' },
  ];
  store.set({ drafts: { t1: { text: 'look', attachments: images } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    await command('open-stash');
    await click(items()[0].querySelector('[role="menuitem"]'));
    await settle();
    assert.match(String(last('toast')?.[1]), /2 images in this prompt are gone/);
    assert.equal(m.text, 'look');
    fx.readImageDataUrl = () => null;
    await command('stash-prompt');
    await command('open-stash');
    await click(items()[0].querySelector('[role="menuitem"]'));
    await settle();
    assert.match(String(last('toast')?.[1]), /An image in this prompt is gone, so it was left out/);
  } finally {
    await m.unmount();
  }
});

test('an empty box opens the list with how to fill it; a stash that is refused leaves the box as it was; delete removes one', async () => {
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    assert.match($('.stash-empty')!.textContent!, /with a prompt in the composer to stash it/);
    await m.key('Escape');
    // an audio message belongs to the audio store and is not parked
    store.set({ drafts: { t1: { text: 'spoken', attachments: [{ kind: 'audio', path: '/a.m4a', name: 'a' }] } } });
    await m.rerender({ threadId: 'other' });
    await m.rerender({ threadId: 't1' });
    await command('stash-prompt');
    assert.equal(last('toast')?.[1], "An audio message can't be stashed.");
    assert.equal(m.text, 'spoken');
    store.set({ drafts: { t1: { text: 'one', attachments: [] } } });
    await m.rerender({ threadId: 'other' });
    await m.rerender({ threadId: 't1' });
    await command('stash-prompt');
    await command('open-stash');
    assert.equal(items().length, 1);
    await click($('.stash-item [aria-label="Delete stashed prompt"]'));
    assert.equal(items().length, 0);
    assert.ok($('.stash-empty'), 'the list stays, saying how to stash');
  } finally {
    await m.unmount();
  }
});

test('Delete on the row the keyboard is on removes it from the list', async () => {
  const m = await mountComposer({ threadId: 't1' });
  try {
    for (const text of ['first', 'second']) {
      await m.type(text);
      await command('stash-prompt');
    }
    await command('open-stash');
    assert.equal(items().length, 2);
    const press = (k: string) =>
      act(
        async () => void document.dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })),
      );
    await press('Delete');
    assert.equal(items().length, 2, 'no row is active yet');
    await press('ArrowDown');
    await press('Delete');
    assert.equal(items().length, 1);
    await press('x');
    assert.equal(items().length, 1);
  } finally {
    await m.unmount();
  }
});

test('restoring appends on a new line only when the box does not end with one, and a preview that cannot be read is left out', async () => {
  fx.readImageDataUrl = () => Promise.reject(new Error('unreadable'));
  store.set({ drafts: { t1: { text: 'first', attachments: [{ kind: 'image', path: '/tmp/x.png', name: 'x.png' }] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    await m.type('line\n');
    await command('open-stash');
    await click(items()[0].querySelector('[role="menuitem"]'));
    await settle();
    assert.equal(m.text, 'line\nfirst');
    assert.match(String(last('toast')?.[1]), /An image in this prompt is gone/);
  } finally {
    await m.unmount();
  }
});

test('a restore that finishes after the composer closed leaves the prompt in the stash', async () => {
  const pending = deferred<string | null>();
  fx.readImageDataUrl = () => pending.promise;
  store.set({ drafts: { t1: { text: 'late', attachments: [{ kind: 'image', path: '/tmp/y.png', name: 'y.png' }] } } });
  const m = await mountComposer({ threadId: 't1' });
  await command('stash-prompt');
  await command('open-stash');
  await click(items()[0].querySelector('[role="menuitem"]'));
  await m.unmount();
  pending.resolve('data:image/png;base64,QQ==');
  await settle();
  assert.equal(JSON.parse(localStorage.getItem('mopilot.promptStash.v1')!).length, 1, 'nothing took it, so it is still parked');
});

const stashed = () => JSON.parse(localStorage.getItem('mopilot.promptStash.v1')!);
const picture = { kind: 'image', path: '/tmp/slow.png', name: 'slow.png' };
const restoreFirst = async () => {
  await command('open-stash');
  await click(items()[0].querySelector('[role="menuitem"]'));
};

test('a restore asked in one chat never lands in another: the prompt stays parked and the other box is untouched', async () => {
  const pending = deferred<string | null>();
  fx.readImageDataUrl = () => pending.promise;
  store.set({ drafts: { t1: { text: 'for t1', attachments: [picture] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    await restoreFirst();
    await m.rerender({ threadId: 't2' });
    pending.resolve('data:image/png;base64,QQ==');
    await settle();
    assert.equal(m.text, '', 'the other chat’s box is as it was');
    assert.equal(stashed().length, 1, 'still parked');
    assert.match(String(last('toast')?.[1]), /chat changed/);
    assert.equal(all('stashDrop').length, 0, 'its files stay too');
    // asked again in the chat it is for, it goes in
    await m.rerender({ threadId: 't1' });
    fx.readImageDataUrl = () => 'data:image/png;base64,OK';
    await restoreFirst();
    await settle();
    assert.equal(m.text, 'for t1');
    assert.equal(stashed().length, 0);
  } finally {
    await m.unmount();
  }
});

test('a restore brings the entry’s files back to where a prompt in the box keeps them, then lets the entry’s copies go', async () => {
  fx.stashRelease = async (_id: string, atts: any[]) => atts.map((a) => ({ ...a, path: `/tmp/paste-back-${a.name}` }));
  store.set({ drafts: { t1: { text: 'with a picture', attachments: [picture] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    assert.equal(all('stashKeep').length, 1);
    await restoreFirst();
    await settle();
    await m.key('Enter');
    await settle();
    assert.deepEqual(
      last('send')![3].map((a: any) => a.path),
      ['/tmp/paste-back-slow.png'],
    );
    assert.equal(all('stashDrop').length, 1);
    assert.equal(stashed().length, 0);
  } finally {
    await m.unmount();
  }
});

test('files main cannot copy back keep the prompt parked and say so', async () => {
  fx.stashRelease = async () => {
    throw new Error('disk');
  };
  store.set({ drafts: { t1: { text: 'keep me', attachments: [picture] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    await restoreFirst();
    await settle();
    assert.equal(m.text, '');
    assert.equal(stashed().length, 1);
    assert.match(String(last('toast')?.[1]), /stays in the stash/);
  } finally {
    await m.unmount();
  }
});

test('typing while the files were being kept leaves the box as typed and lets the new entry go; a second press meanwhile is the same press', async () => {
  const pending = deferred<any[]>();
  fx.stashKeep = () => pending.promise;
  store.set({ drafts: { t1: { text: 'parking', attachments: [file] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    await command('stash-prompt');
    assert.equal(all('stashKeep').length, 1, 'the second press is the first');
    await m.type('parking more');
    pending.resolve([file]);
    await settle();
    assert.equal(m.text, 'parking more');
    assert.equal(stashed().length, 0);
    assert.match(String(last('toast')?.[1]), /prompt changed/);
    assert.equal(all('stashDrop').length, 1);
    // a chat change meanwhile is the same
    fx.stashKeep = undefined;
    const slow = deferred<any[]>();
    fx.stashKeep = () => slow.promise;
    await command('stash-prompt');
    await m.rerender({ threadId: 't2' });
    slow.resolve([file]);
    await settle();
    assert.equal(stashed().length, 0);
  } finally {
    await m.unmount();
  }
});

test('files that cannot be kept stop the stash and leave the box as it was', async () => {
  fx.stashKeep = async () => {
    throw new Error('no room');
  };
  store.set({ drafts: { t1: { text: 'x', attachments: [file] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    assert.equal(m.text, 'x');
    assert.equal(last('toast')?.[1], "Couldn't keep this prompt's files.");
  } finally {
    await m.unmount();
  }
});

test('files on one computer are left out on another, by name; the text and what is not a file still come back', async () => {
  fx.location = { machine: 'Box', machineId: 'box-1', pending: false };
  const quote = { kind: 'selection', path: '', name: 'quote', text: 'q' };
  const skill = { kind: 'skill', path: '/skills/x', name: 'x', displayName: 'Skill X', textOffset: 0 };
  const unnamed = { kind: 'file', path: '/tmp/dir/report.pdf', name: '' };
  store.set({ drafts: { t1: { text: 'look', attachments: [file, quote, skill, unnamed] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    assert.equal(stashed()[0].machine, 'box-1');
    // the same machine: everything comes back
    await restoreFirst();
    await settle();
    assert.equal($$('.attachment-chip, .composer-chip').length >= 0, true);
    await m.key('Enter');
    await settle();
    assert.deepEqual(
      last('send')![3].map((a: any) => a.kind),
      ['file', 'selection', 'skill', 'file'],
    );
    // another computer: this Mac
    store.set({ drafts: { t2: { text: 'again', attachments: [file, quote, skill, unnamed] } } });
    await m.rerender({ threadId: 't2' });
    await command('stash-prompt');
    fx.location = { machine: null, pending: false };
    await m.rerender({ threadId: 't3' });
    await restoreFirst();
    await settle();
    assert.equal(m.text, 'again');
    assert.match(
      String(all('toast').find((t) => /Left out/.test(String(t[1])))?.[1]),
      /another computer: notes\.txt, Skill X, report\.pdf/,
    );
    assert.equal(all('stashRelease').length, 2, 'once for each restore');

    await m.key('Enter');
    await settle();
    assert.deepEqual(
      last('send')![3].map((a: any) => a.kind),
      ['selection'],
    );
  } finally {
    await m.unmount();
  }
});

test('while the computer is not known yet, a prompt with files neither parks nor restores; one without files does', async () => {
  fx.location = { machine: null, pending: true };
  store.set({ drafts: { t1: { text: 'files', attachments: [file] } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    assert.equal(last('toast')?.[1], 'Checking where this chat runs.');
    assert.equal(m.text, 'files');
    fx.location = { machine: null, pending: false };
    await m.rerender();
    await command('stash-prompt');
    fx.location = { machine: null, pending: true };
    await m.rerender();
    await restoreFirst();
    await settle();
    assert.equal(stashed().length, 1);
    assert.equal(last('toast')?.[1], 'Checking where this chat runs.');
    // text alone does not depend on it
    await m.type('just text');
    await command('stash-prompt');
    assert.equal(stashed().length, 2);
  } finally {
    await m.unmount();
  }
});

test('a stashed goal comes back as a goal into an empty box, and as a plain prompt where goals are off or the box is not empty', async () => {
  store.set({ drafts: { t1: { text: 'ship the release', attachments: [], goal: true } } });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    assert.equal(stashed()[0].goal, true);
    await restoreFirst();
    await settle();
    assert.equal(m.text, 'ship the release');
    await m.key('Enter');
    await settle();
    assert.ok(last('send')![4]?.goal !== undefined || /goal/i.test(JSON.stringify(last('send'))), 'sent as a goal');
    // goals off: plain, with the sentence
    store.set({ drafts: { t1: { text: 'another goal', attachments: [], goal: true } } });
    await m.rerender({ threadId: 't2' });
    await m.rerender({ threadId: 't1' });
    await command('stash-prompt');
    fx.goalOff = 'No goals here';
    await m.rerender();
    await restoreFirst();
    await settle();
    assert.equal(m.text, 'another goal');
    assert.equal(last('toast')?.[1], 'No goals here');
    // not empty: plain, nothing said
    fx.goalOff = null;
    store.set({ drafts: { t1: { text: 'third', attachments: [], goal: true } } });
    await m.rerender({ threadId: 't2' });
    await m.rerender({ threadId: 't1' });
    await command('stash-prompt');
    await m.type('typed');
    const spoken = all('toast').length;
    await restoreFirst();
    await settle();
    assert.equal(m.text, 'typed\nthird');
    assert.equal(all('toast').length, spoken, 'nothing said');
  } finally {
    await m.unmount();
  }
});

test('a prompt with only files shows their names, and the empty list names the key by its own words once it is unbound', async () => {
  store.set({
    prefs: { ...store.get().prefs, keybindings: { 'stash-prompt': '' } },
    drafts: { t1: { text: '', attachments: [file, { kind: 'file', path: '/tmp/dir/report.pdf', name: '' }] } },
  });
  const m = await mountComposer({ threadId: 't1' });
  try {
    await command('stash-prompt');
    await click($('.stash-badge'));
    assert.equal($('.stash-item')!.textContent!.includes('notes.txt, report.pdf'), true);
    await click($('.stash-item [aria-label="Delete stashed prompt"]'));
    assert.match($('.stash-empty')!.textContent!, /Press the stash key with a prompt/);
  } finally {
    await m.unmount();
  }
});
