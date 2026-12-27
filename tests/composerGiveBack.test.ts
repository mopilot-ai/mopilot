// Input that did not go out goes back where it was typed (src/components/composer/composerGiveBack.ts), and never over what was typed meanwhile. Data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mockSource } from './support/stubs.ts';

let drafts: Record<string, any> = {};
const written: unknown[][] = [];
mockSource('src/store/core.ts', {
  get: () => ({ drafts }),
  setDraft: (key: string, d: unknown) => void written.push([key, d]),
});
const { makeGiveBack } = await import('../src/components/composer/composerGiveBack.ts');

const picture = { kind: 'image', path: '/p.png', name: 'p.png' };
function box(o: { open?: boolean; value?: string; held?: unknown[]; goalMode?: boolean } = {}) {
  const calls: unknown[][] = [];
  const give = makeGiveBack({
    draftKey: 'a',
    currentDraftKey: { current: o.open === false ? 'b' : 'a' },
    taRef: { current: o.open === false ? null : { value: o.value ?? '' } },
    currentDraftOptions: { current: { attachments: o.held ?? [], goalMode: o.goalMode ?? false } },
    setText: (v: unknown) => void calls.push(['text', v]),
    setAttachments: (v: unknown) => void calls.push(['attachments', v]),
    setGoalMode: (v: unknown) => void calls.push(['goal', v]),
  } as never);
  return { give, calls };
}

test('into the open box when it is empty, with the goal flag only when one is given; the saved draft follows', () => {
  drafts = { a: { text: '', attachments: [], goal: true } };
  written.length = 0;
  const one = box({ goalMode: true });
  one.give('line', [picture as never]);
  assert.deepEqual(one.calls, [
    ['text', 'line'],
    ['attachments', [picture]],
  ]);
  assert.deepEqual(written.at(-1), ['a', { text: 'line', attachments: [picture], goal: true }], 'the box keeps its goal mode');
  const two = box();
  two.give('goal line', [], false);
  assert.deepEqual(two.calls.at(-1), ['goal', false]);
  assert.deepEqual(written.at(-1), ['a', { text: 'goal line', attachments: [], goal: false }]);
});

test('nothing is given back over typed text or attachments, into a chat with no saved draft, or a saved draft with something in it', () => {
  drafts = { a: { text: '', attachments: [] } };
  written.length = 0;
  for (const typed of [box({ value: 'typed' }), box({ held: [picture] })]) {
    typed.give('line', []);
    assert.deepEqual(typed.calls, []);
  }
  drafts = {};
  box().give('line', []);
  // the chat is not open: the saved draft takes it, unless it has something
  drafts = { a: { text: 'kept', attachments: [] } };
  box({ open: false }).give('line', []);
  drafts = { a: { text: '', attachments: [picture] } };
  box({ open: false }).give('line', []);
  assert.deepEqual(written, []);
  drafts = { a: { text: '', attachments: [], goal: true } };
  const away = box({ open: false });
  away.give('line', []);
  assert.deepEqual(away.calls, []);
  assert.deepEqual(written, [['a', { text: 'line', attachments: [], goal: true }]]);
});
