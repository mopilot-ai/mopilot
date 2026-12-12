// The rewind dialog (src/components/thread/RewindDialog.tsx, src/store/rewindChoice.ts): names the changed files, says what else a restore does, offers Undo only where one exists, and offers Cancel, Keep files and Restore files; Escape, a click outside and a newer question cancel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { render, settle } from './support/thread-kit.ts';

const { askRewind } = await import('../src/store/rewindChoice.ts');
const { RewindDialog } = await import('../src/components/thread/RewindDialog.tsx');

test('the dialog names the files and the three choices; Undo is offered only where there is one; Escape, outside and a newer question cancel', async () => {
  const v = await render(h(RewindDialog));
  assert.equal(v.$('[role="dialog"]'), null);
  const first = askRewind({ files: ['a.ts'], more: 0, undo: true, note: 'Commits stay.' });
  await settle();
  assert.match(v.$('.mk-sub')!.textContent!, /1 file changed since then:\s*a\.ts.*You can undo it afterwards\.Commits stay\./s);
  assert.deepEqual(
    v.$$('button').map((b) => b.textContent),
    ['Cancel', 'Keep files', 'Restore files'],
  );
  const second = askRewind({ files: ['a', 'b'], more: 3, undo: false });
  assert.equal(await first, 'cancel');
  await settle();
  assert.match(v.$('.mk-sub')!.textContent!, /5 files changed since then:\s*a\nb\n…and 3 more/);
  assert.doesNotMatch(v.$('.mk-sub')!.textContent!, /undo it afterwards/);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(await second, 'cancel');
  for (const [button, answer] of [
    ['Cancel', 'cancel'],
    ['Keep files', 'keep'],
    ['Restore files', 'restore'],
  ] as const) {
    const q = askRewind({ files: ['a'], more: 0, undo: false });
    await settle();
    v.$$('button')
      .find((b) => b.textContent === button)!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    assert.equal(await q, answer);
  }
  const q = askRewind({ files: ['a'], more: 0, undo: false });
  await settle();
  v.$('.sketch-backdrop')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  assert.equal(await q, 'cancel');
  await v.unmount();
});
