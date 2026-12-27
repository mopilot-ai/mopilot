// The prompt stash (src/lib/promptStash.ts): parking a draft with its attachments, keeping it on this device, and refusing
// rather than dropping. Data is made up.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement, act } from 'react';
import { render } from './support/shell-panels-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { native } from '../src/lib/native.ts';
import { STASH_MAX, STASH_MAX_CHARS, deleteStashed, resetStash, stashPrompt, sweepStashFiles, useStash } from '../src/lib/promptStash.ts';

const KEY = 'mopilot.promptStash.v1';
const image = { kind: 'image', path: '/tmp/a.png', name: 'a.png', previewUrl: 'data:image/png;base64,AAAA' } as const;

// main keeps a stashed prompt's files (electron/platform/stashFiles.cjs): here it answers with a path of its own and records what it was asked
const asked: unknown[][] = [];
let keepAnswer: (id: string, atts: any[]) => Promise<any[]> = async (id, atts) =>
  atts.map((a) => ({ ...a, path: `/kept/${id}/${a.name}` }));
let dropAnswer: (id: string) => Promise<void> = async () => {};
installNativeStub({
  fs: {
    stashKeep: (id: string, atts: any[]) => (asked.push(['keep', id]), keepAnswer(id, atts)),
    stashDrop: (id: string) => (asked.push(['drop', id]), dropAnswer(id)),
    stashSweep: async (ids: string[]) => void asked.push(['sweep', ids]),
  },
} as never);

beforeEach(() => {
  localStorage.clear();
  resetStash();
  asked.length = 0;
  keepAnswer = async (id, atts) => atts.map((a) => ({ ...a, path: `/kept/${id}/${a.name}` }));
  dropAnswer = async () => {};
});

test('a parked prompt keeps its text and attachments (an inline preview is rebuilt later) and the newest comes first', async () => {
  const first = await stashPrompt({ text: 'one', attachments: [image], machine: '' }, 1000);
  const second = await stashPrompt({ text: 'two', attachments: [], machine: '' }, 2000);
  assert.ok(first.ok && second.ok);
  const saved = JSON.parse(localStorage.getItem(KEY)!);
  assert.deepEqual(
    saved.map((e: { text: string }) => e.text),
    ['two', 'one'],
  );
  assert.deepEqual(saved[1].attachments, [{ kind: 'image', path: `/kept/${saved[1].id}/a.png`, name: 'a.png' }], 'the copy main kept');
  assert.equal(saved[1].createdAt, 1000);
  // a new window reads it back
  resetStash();
  const { id } = first as { id: string };
  assert.equal(deleteStashed(id), true);
  assert.equal(deleteStashed(id), false, 'gone already');
  assert.equal(JSON.parse(localStorage.getItem(KEY)!).length, 1);
});

test('nothing, an audio message, a full stash and an oversized prompt are refused with why, and change nothing', async () => {
  assert.deepEqual(await stashPrompt({ text: '  ', attachments: [], machine: '' }), { ok: false, why: 'Nothing to stash.' });
  assert.deepEqual(await stashPrompt({ text: 'x', attachments: [{ kind: 'audio', path: '/a.m4a', name: 'a' }], machine: '' }), {
    ok: false,
    why: "An audio message can't be stashed.",
  });
  assert.equal(localStorage.getItem(KEY), null);
  assert.deepEqual(await stashPrompt({ text: 'x'.repeat(STASH_MAX_CHARS), attachments: [], machine: '' }), {
    ok: false,
    why: 'This is too large to stash.',
  });
  for (let i = 0; i < STASH_MAX; i++) assert.ok((await stashPrompt({ text: `p${i}`, attachments: [], machine: '' }, i)).ok);
  assert.deepEqual(await stashPrompt({ text: 'one more', attachments: [], machine: '' }), {
    ok: false,
    why: `The stash is full (${STASH_MAX}). Delete one first.`,
  });
  assert.equal(JSON.parse(localStorage.getItem(KEY)!).length, STASH_MAX, 'nothing parked was dropped');
});

test('a device that will not keep it refuses, and leaves the stash as it was', async () => {
  assert.ok((await stashPrompt({ text: 'kept', attachments: [], machine: '' })).ok);
  const store = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => ({
      getItem: (k: string) => store.value.getItem(k),
      setItem: () => {
        throw new Error('quota');
      },
    }),
  });
  try {
    assert.deepEqual(await stashPrompt({ text: 'lost?', attachments: [], machine: '' }), {
      ok: false,
      why: "Couldn't save the stash on this device.",
    });
  } finally {
    Object.defineProperty(globalThis, 'localStorage', store);
  }
  assert.deepEqual(
    JSON.parse(localStorage.getItem(KEY)!).map((e: { text: string }) => e.text),
    ['kept'],
  );
});

test('a damaged saved stash reads as what is valid in it', async () => {
  localStorage.setItem(KEY, JSON.stringify([{ id: 'ok', text: 'fine', attachments: [], createdAt: 1 }, { id: 2 }, null]));
  assert.ok((await stashPrompt({ text: 'new', attachments: [], machine: '' })).ok);
  assert.deepEqual(
    JSON.parse(localStorage.getItem(KEY)!)
      .map((e: { id: string }) => e.id)
      .slice(1),
    ['ok'],
  );
  resetStash();
  localStorage.setItem(KEY, '{not json');
  assert.ok((await stashPrompt({ text: 'again', attachments: [], machine: '' })).ok);
  resetStash();
  localStorage.setItem(KEY, '{}');
  assert.ok((await stashPrompt({ text: 'object', attachments: [], machine: '' })).ok);
});

test('the list follows this window and another window’s changes', async () => {
  const seen: string[][] = [];
  function List() {
    seen.push(useStash().map((e) => e.text));
    return null;
  }
  const r = await render(createElement(List));
  await act(async () => void stashPrompt({ text: 'mine', attachments: [], machine: '' }, 1));
  assert.deepEqual(seen.at(-1), ['mine']);
  // another window wrote the key: this one reads it again
  localStorage.setItem(KEY, JSON.stringify([{ id: 'x', text: 'theirs', attachments: [], createdAt: 2 }]));
  await act(async () => void window.dispatchEvent(new (window as any).StorageEvent('storage', { key: KEY })));
  assert.deepEqual(seen.at(-1), ['theirs']);
  await act(async () => void window.dispatchEvent(new (window as any).StorageEvent('storage', { key: 'other' })));
  await r.unmount();
});

test('a device with no storage, or one that will not let it be read, holds the stash for this window only', async () => {
  const store = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => undefined });
    resetStash();
    assert.deepEqual(await stashPrompt({ text: 'nowhere', attachments: [], machine: '' }), {
      ok: false,
      why: "Couldn't save the stash on this device.",
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => {
        throw new Error('SecurityError');
      },
    });
    resetStash();
    assert.deepEqual(await stashPrompt({ text: 'denied', attachments: [], machine: '' }), {
      ok: false,
      why: "Couldn't save the stash on this device.",
    });
  } finally {
    Object.defineProperty(globalThis, 'localStorage', store);
    resetStash();
  }
});

test('the stash owns the files it holds: kept at stash time, dropped with the entry, never when there are none', async () => {
  const none = await stashPrompt({ text: 'plain', attachments: [], machine: '' });
  assert.deepEqual(asked, [], 'no files: main is not asked');
  const withFile = await stashPrompt({ text: 'pic', attachments: [image], machine: 'm1', goal: true });
  assert.ok(none.ok && withFile.ok);
  assert.equal(asked[0][0], 'keep');
  const saved = JSON.parse(localStorage.getItem(KEY)!);
  assert.equal(saved[0].machine, 'm1');
  assert.equal(saved[0].goal, true);
  assert.equal(saved[1].goal, undefined);
  asked.length = 0;
  assert.equal(deleteStashed((none as { id: string }).id), true);
  assert.deepEqual(asked, [], 'an entry without files has nothing to drop');
  resetStash(); // read back from the device, goal flag and all
  assert.equal(deleteStashed((withFile as { id: string }).id), true);
  assert.deepEqual(asked, [['drop', (withFile as { id: string }).id]]);
  // a drop main cannot do does not fail the delete
  dropAnswer = async () => {
    throw new Error('busy');
  };
  const again = await stashPrompt({ text: 'again', attachments: [image], machine: '' });
  assert.equal(deleteStashed((again as { id: string }).id), true);
});

test('files that cannot be kept refuse the stash; a stash that fails to save lets its files go', async () => {
  keepAnswer = async () => {
    throw new Error('disk full');
  };
  assert.deepEqual(await stashPrompt({ text: 'x', attachments: [image], machine: '' }), {
    ok: false,
    why: "Couldn't keep this prompt's files.",
  });
  assert.equal(localStorage.getItem(KEY), null);
  keepAnswer = async (_id, atts) => atts;
  const store = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => ({
      getItem: () => '[]',
      setItem: () => {
        throw new Error('quota');
      },
    }),
  });
  try {
    resetStash();
    asked.length = 0;
    const r = await stashPrompt({ text: 'x', attachments: [image], machine: '' });
    assert.equal(r.ok, false);
    assert.deepEqual(
      asked.map((a) => a[0]),
      ['keep', 'drop'],
    );
  } finally {
    Object.defineProperty(globalThis, 'localStorage', store);
  }
});

test('a stash another window filled up while the files were copied is full when this one looks again', async () => {
  keepAnswer = async (_id, atts) => {
    const others = Array.from({ length: STASH_MAX }, (_, i) => ({ id: `o${i}`, text: 't', attachments: [], createdAt: i, machine: '' }));
    localStorage.setItem(KEY, JSON.stringify(others));
    window.dispatchEvent(new (window as any).StorageEvent('storage', { key: KEY }));
    return atts;
  };
  const r = await stashPrompt({ text: 'x', attachments: [image], machine: '' });
  assert.deepEqual(r, { ok: false, why: `The stash is full (${STASH_MAX}). Delete one first.` });
  assert.equal(asked.at(-1)?.[0], 'drop');
  // and one that grew too large meanwhile
  localStorage.clear();
  resetStash();
  keepAnswer = async (_id, atts) => {
    localStorage.setItem(
      KEY,
      JSON.stringify([{ id: 'big', text: 'x'.repeat(STASH_MAX_CHARS), attachments: [], createdAt: 1, machine: '' }]),
    );
    window.dispatchEvent(new (window as any).StorageEvent('storage', { key: KEY }));
    return atts;
  };
  assert.deepEqual(await stashPrompt({ text: 'y', attachments: [image], machine: '' }), { ok: false, why: 'This is too large to stash.' });
});

test('an entry saved before machines were remembered reads as this Mac’s; the sweep names the live entries once, and a refusal is ignored', async () => {
  localStorage.setItem(KEY, JSON.stringify([{ id: 'old', text: 'fine', attachments: [], createdAt: 1 }]));
  resetStash();
  sweepStashFiles();
  sweepStashFiles();
  assert.deepEqual(asked, [['sweep', ['old']]], 'once per window');
  assert.equal(JSON.parse(localStorage.getItem(KEY)!)[0].machine, undefined, 'storage is untouched');
  resetStash();
  native.fs.stashSweep = async () => {
    throw new Error('no');
  };
  assert.doesNotThrow(() => sweepStashFiles());
  await new Promise((r) => setTimeout(r, 0));
});
