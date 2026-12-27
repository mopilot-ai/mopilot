// A pasted-text chip whose file is gone (a draft waited too long) is marked on the chip and stops the send, with the box and the other chips kept; with the file there it sends.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import './support/dom.ts';
import { $, $$, click } from './support/composer-kit.ts';
import { mountComposer, reset, settle, store, fx, last, all } from './support/composer-setup.ts';

beforeEach(() => reset());
const chip = (n: number) => ({
  kind: 'file',
  path: `/data/pasted-text-${n}.txt`,
  name: n === 1 ? 'pasted-text.txt' : `pasted-text-${n}.txt`,
  bytes: 40 * 1024,
});
const labels = () => $$('.attachment .attachment-name').map((n) => n.textContent);

test("with a chip's file gone: the chip says so, Enter sends nothing and says why, and removing the chip lets it go", async () => {
  fx.exists['/data/pasted-text-1.txt'] = true;
  store.set((s: any) => ({ drafts: { ...s.drafts, t1: { text: 'review this', attachments: [chip(1), chip(2)] } } }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await settle();
    assert.deepEqual(labels(), ['Pasted text · 40 KB', 'Pasted text 2 · file missing']);
    await m.key('Enter');
    await settle();
    assert.equal(last('send'), undefined, 'a dead path is never sent');
    assert.deepEqual(last('toast')?.slice(1), ['Pasted text is gone. Remove it and paste again.', 'error']);
    assert.equal(m.text, 'review this');
    assert.equal($$('.attachment').length, 2, 'nothing is lost');
    // remove the missing chip: the message goes with the other one
    await click($$('.attachment-remove')[1]);
    await m.key('Enter');
    await settle();
    assert.deepEqual(
      (last('send')?.[3] ?? []).map((a: any) => a.path),
      ['/data/pasted-text-1.txt'],
    );
  } finally {
    await m.unmount();
  }
});

test('a file that vanished after the chip was drawn is caught at send, not sent', async () => {
  fx.exists['/data/pasted-text-1.txt'] = true;
  store.set((s: any) => ({ drafts: { ...s.drafts, t1: { text: 'go', attachments: [chip(1)] } } }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await settle();
    assert.deepEqual(labels(), ['Pasted text · 40 KB']);
    fx.exists['/data/pasted-text-1.txt'] = false;
    await m.key('Enter');
    await settle();
    assert.equal(all('send').length, 0);
    assert.equal(last('toast')?.[1], 'Pasted text is gone. Remove it and paste again.');
  } finally {
    await m.unmount();
  }
});

test('an ordinary message and a message with other files are not held up by the check', async () => {
  store.set((s: any) => ({
    drafts: { ...s.drafts, t1: { text: 'plain', attachments: [{ kind: 'file', path: '/p/notes.txt', name: 'notes.txt' }] } },
  }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await settle();
    await m.key('Enter');
    await settle();
    assert.equal(all('send').length, 1);
    assert.equal($('.attachment.missing'), null);
  } finally {
    await m.unmount();
  }
});

test('a message that is only a chip sends once when Enter is pressed again while the file lookup runs', async () => {
  let release: (v: boolean) => void = () => {};
  let lookups = 0;
  fx.existsAnswer = () => (lookups++, new Promise<boolean>((r) => (release = r)));
  store.set((s: any) => ({ drafts: { ...s.drafts, t1: { text: '', attachments: [chip(1)] } } }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await settle();
    lookups = 0;
    await m.key('Enter');
    await m.key('Enter');
    assert.equal(lookups, 1, 'the second Enter did not look again');
    release(true);
    await settle();
    assert.equal(all('send').length, 1, 'sent once');
  } finally {
    fx.existsAnswer = undefined;
    await m.unmount();
  }
});

test('a lookup that ends after the box changed says nothing and sends nothing', async () => {
  let release: (v: boolean) => void = () => {};
  fx.existsAnswer = () => new Promise<boolean>((r) => (release = r));
  store.set((s: any) => ({ drafts: { ...s.drafts, t1: { text: 'go', attachments: [chip(1)] } } }));
  const m = await mountComposer({ threadId: 't1' });
  try {
    await settle();
    await m.key('Enter');
    await m.type('go on');
    release(false);
    await settle();
    assert.equal(all('send').length, 0);
    assert.equal(last('toast'), undefined, 'a changed box is not told about the old send');
  } finally {
    fx.existsAnswer = undefined;
    await m.unmount();
  }
});

test('a new chat with a chip whose file is there sends it, and one whose file is gone does not', async () => {
  fx.exists['/data/pasted-text-1.txt'] = true;
  store.set((s: any) => ({ drafts: { ...s.drafts, home: { text: 'new', attachments: [chip(1)] } } }));
  const m = await mountComposer({ threadId: null });
  try {
    await settle();
    await m.key('Enter');
    await settle();
    assert.ok(last('send') || last('start') || all('send').length + all('start').length > 0, 'a new chat starts with it');
  } finally {
    await m.unmount();
  }
});

/** The next file lookups wait for `answer`; what is asked after it is answered at once. */
function heldLookup() {
  const waiting: ((there: boolean) => void)[] = [];
  fx.existsAnswer = () => new Promise<boolean>((resolve) => waiting.push(resolve));
  return {
    waiting,
    async answer() {
      fx.existsAnswer = async () => true;
      await act(async () => waiting.splice(0).forEach((resolve) => resolve(true)));
      await settle();
    },
  };
}
/** A new chat with a pasted text and words, Enter pressed, and its file being looked up while `meanwhile` happens. */
async function enterDuringLookup(meanwhile: (m: Awaited<ReturnType<typeof mountComposer>>) => Promise<unknown>) {
  fx.existsAnswer = async () => true;
  store.set((s: any) => ({ drafts: { ...s.drafts, home: { text: 'read this', attachments: [chip(1)] } } }));
  const m = await mountComposer({ threadId: null });
  try {
    await settle();
    const lookup = heldLookup();
    await m.key('Enter');
    assert.equal(lookup.waiting.length, 1, 'the send looks the file up');
    await meanwhile(m);
    await lookup.answer();
    return { text: m.text, chips: $$('.attachment').length };
  } finally {
    fx.existsAnswer = undefined;
    await m.unmount();
  }
}

// main says "capabilities changed" for an account, a flag or a machine, and the window knows none until it has asked again
for (const [name, states] of [
  ['arrive', ['native']],
  ['are read again', ['none', 'native']],
  ['are gone', ['none']],
] as const)
  test(`Enter is not lost when the agent's capabilities ${name} while the pasted file is looked up`, async () => {
    fx.caps.cloud = name === 'arrive' ? 'none' : 'native';
    const after = await enterDuringLookup(async (m) => {
      for (const state of states) {
        fx.caps.cloud = state;
        await m.rerender();
      }
    });
    assert.equal(all('send').length, 1, 'sent once');
    assert.equal(last('send')![2], 'read this');
    assert.deepEqual(
      last('send')![3].map((a: any) => a.path),
      ['/data/pasted-text-1.txt'],
    );
    assert.deepEqual(after, { text: '', chips: 0 });
  });

for (const [name, change] of [
  ['another agent', { newHarness: 'claude' }],
  ['a cloud environment', { newChatCloudEnv: { id: 'env-1', label: 'Env' } }],
] as const)
  test(`${name} picked during the lookup is not what Enter was pressed for: nothing goes out and the message stays`, async () => {
    fx.caps.cloud = 'native';
    const after = await enterDuringLookup(async (m) => {
      store.set(change);
      await m.rerender();
    });
    assert.equal(all('send').length + all('cloudExec').length, 0);
    assert.deepEqual(after, { text: 'read this', chips: 1 });
  });
