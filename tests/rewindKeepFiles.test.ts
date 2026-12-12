// The rewind question with `chat.rewindKeepFiles` on (src/store/rewindFiles.ts, src/store/rewindChoice.ts, src/components/thread/RewindDialog.tsx), the same on every harness since it is the file checkpoint's plan that decides: Keep files rewinds the conversation only, Restore files restores (after the list is read again) and offers Undo, Cancel stops, a list that changed meanwhile refuses, and a rewind with no file to restore asks nothing new.
import { test, mock, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, impl, resetAll, flush, bootImpls } from './support/store-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, resetState } = await loadStore();
const { answerRewind, pendingRewind } = await import('../src/store/rewindChoice.ts');
const set = S.useStore.setState;
const texts = () => S.useStore.getState().toasts.map((t) => t.text);
(globalThis as any).confirm = () => assert.fail('the flag replaces the yes/no question');

before(async () => {
  bootImpls();
  await S.boot();
  await flush();
});
beforeEach(() => {
  resetState();
  resetAll();
  impl['flags.isEnabled'] = () => true;
  impl['session.snapshot'] = async () => null;
  impl['codex.leased'] = async () => ({ result: {} });
  impl['checkpoints.plan'] = async () => ({ ok: true, files: ['a.ts', 'b.md'] });
  impl['checkpoints.restore'] = async () => ({ ok: true, restored: 2, undo: 'u-1' });
  set({
    threads: { r: { id: 'r', cwd: '/w/p', updatedAt: 1 } as any },
    runtime: { r: { turns: [{ id: 'a' }, { id: 'b' }] } as any },
  });
});

/** Run a rewind, answer the open question, and give the rewind's result. */
async function rewind(answer: Parameters<typeof answerRewind>[0], between?: () => void) {
  const r = S.revertThread('r', 'b');
  await flush();
  between?.();
  answerRewind(answer);
  return r;
}

test('the question lists the files, says what else a restore does and offers Undo; Keep files rewinds the conversation only', async () => {
  const r = S.revertThread('r', 'b');
  await flush();
  assert.deepEqual(pendingRewind(), {
    files: ['a.ts', 'b.md'],
    more: 0,
    undo: true,
    note: 'Commits stay: the files go back as uncommitted changes. Ignored files and submodules stay as they are.',
  });
  answerRewind('keep');
  assert.equal(await r, true);
  assert.deepEqual(callsOf('checkpoints.restore'), []);
  assert.equal(callsOf('codex.leased').length, 1);
  assert.deepEqual(texts(), []);
});

test('Restore files reads the list again, restores and offers Undo; Cancel stops', async () => {
  assert.equal(await rewind('cancel'), false);
  assert.deepEqual(callsOf('codex.leased'), []);
  assert.equal(await rewind('restore'), true);
  assert.equal(callsOf('checkpoints.plan').length, 3);
  assert.deepEqual(callsOf('checkpoints.restore'), [['r', 'b', '/w/p', ['a.ts', 'b.md']]]);
  assert.equal(texts().at(-1), 'Restored 2 files');
});

test('a list that changed while the question was open, a turn that started, or a read that failed refuses with nothing restored', async () => {
  for (const later of [
    async () => ({ ok: true, files: ['a.ts', 'c.ts'] }),
    async () => ({ ok: true, files: [] }),
    async () => ({ ok: true, none: 'checkpoint' }),
    async () => ({ ok: false, error: 'Stop the turn running in this folder first.' }),
    async () => {
      throw new Error('gone');
    },
  ]) {
    texts().length = 0;
    const first = impl['checkpoints.plan'];
    let n = 0;
    impl['checkpoints.plan'] = (...a: any[]) => (n++ ? (later as any)() : first(...a));
    assert.equal(await rewind('restore'), false);
    assert.equal(texts().at(-1), 'This chat changed. Try again.');
    impl['checkpoints.plan'] = first;
  }
  assert.deepEqual([callsOf('checkpoints.restore'), callsOf('codex.leased')], [[], []]);
});

test('a rewind with no file to restore, or none checkpointed, asks nothing and says so afterwards as before', async () => {
  impl['checkpoints.plan'] = async () => ({ ok: true, files: [] });
  assert.equal(await S.revertThread('r', 'b'), true);
  impl['checkpoints.plan'] = async () => ({ ok: true, none: 'checkpoint' });
  assert.equal(await S.revertThread('r', 'b'), true);
  assert.match(texts().at(-1)!, /no file checkpoint/);
  set({ threads: { r: { id: 'r', updatedAt: 1 } as any } });
  assert.equal(await S.revertThread('r', 'b'), true);
  assert.equal(pendingRewind(), null);
});
