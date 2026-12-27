// Restart from here on opencode (electron/session/switchRestart.cjs): a new session of the same harness from the earlier turns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './support/acp-switch-world.ts';

const CHAT = 'acp:opencode:old';

/** A chat of two finished turns on its first opencode session. */
function twoTurns(s: any) {
  s.items.append(CHAT, { t: 'session', sessionId: 'old-native', cwd: '/repo' });
  for (const [n, word] of [
    [1, 'alpha'],
    [2, 'beta'],
  ] as const) {
    s.items.append(CHAT, {
      t: 'user',
      at: n * 10,
      turnId: `t${n}`,
      user: { id: `u${n}`, content: [{ type: 'text', text: `say ${word}` }] },
    });
    s.items.append(CHAT, { t: 'end', at: n * 10 + 1, turnId: `t${n}`, stopReason: 'end_turn' });
  }
}
const restart = (keep: number) => ({ harness: 'acp:opencode', model: null, modelLabel: '', mode: 'auto', restart: { keep } });

test('a restart opens a new session from the turns before the cut and hides the rest', async (t) => {
  const s = setup(t);
  twoTurns(s);
  const r = await s.runner.perform(CHAT, restart(1));
  assert.equal(r.ready, true);
  assert.match(r.prefix, /say alpha/);
  assert.doesNotMatch(r.prefix, /say beta/);
  assert.equal(r.note.text, 'Restarted from here');
  const segs = s.chats.record(CHAT).segments;
  assert.equal(segs.length, 2);
  assert.deepEqual([segs[0].count, segs[1].start, segs[1].kind], [1, 1, 'acp:opencode']);
  assert.notEqual(segs[1].nativeId, segs[0].nativeId);
  const done = s.events.findLast((e: any) => e.kind === 'switched');
  assert.equal(done.restart, 1);
  assert.equal(done.start, 1);
});

test('a cut past the last turn keeps them all', async (t) => {
  const s = setup(t);
  twoTurns(s);
  const all = await s.runner.perform(CHAT, restart(99));
  assert.match(all.prefix, /say beta/);
  assert.equal(s.chats.record(CHAT).segments.at(-1).start, 2);
});

test('a cut before the first turn starts the new session with no earlier turns', async (t) => {
  const s = setup(t);
  twoTurns(s);
  const none = await s.runner.perform(CHAT, restart(-3));
  assert.equal(none.ready, true);
  assert.doesNotMatch(none.prefix, /say alpha/);
  assert.equal(s.chats.record(CHAT).segments[0].count, 0);
});

test('a cut inside an earlier harness segment is refused and changes nothing', async (t) => {
  const s = setup(t);
  twoTurns(s);
  assert.equal((await s.runner.perform(CHAT, { harness: 'claude', model: '', modelLabel: '', mode: 'auto' })).ready, true);
  const r = await s.runner.perform(CHAT, restart(1));
  assert.equal(r.ready, false);
  assert.match(r.error, /earlier harness/);
  assert.equal(s.chats.record(CHAT).segments.length, 2);
  assert.ok(s.events.some((e: any) => e.kind === 'toast' && e.level === 'error' && /earlier harness/.test(e.text)));
});

test('a session that does not open keeps the chat as it was and says why', async (t) => {
  const s = setup(t, {
    newSession: async () => {
      throw new Error('no session');
    },
  });
  twoTurns(s);
  const r = await s.runner.perform(CHAT, restart(1));
  assert.equal(r.ready, false);
  assert.match(r.error, /Couldn't restart opencode: no session/);
  assert.equal(s.chats.record(CHAT).segments.length, 1);
});

for (const how of ['refuses', 'throws'] as const) {
  test(`a chat record write that ${how} leaves the restart unsettled`, async (t) => {
    const s = setup(t);
    twoTurns(s);
    s.chats.commit =
      how === 'refuses'
        ? () => false
        : () => {
            throw new Error('disk');
          };
    const r = await s.runner.perform(CHAT, restart(1));
    assert.equal(r.ready, false);
    assert.match(r.error, /could not save/);
  });
}

test('a segment-end handler that fails does not undo the restart', async (t) => {
  const s = setup(t);
  twoTurns(s);
  s.runner.segmentEnded = () => {
    throw new Error('late');
  };
  assert.equal((await s.runner.perform(CHAT, restart(1))).ready, true);
});

test('a branch note carries only the turns before the cut, and every turn without one', async (t) => {
  const s = setup(t);
  twoTurns(s);
  const first = await s.runner.summaryNote(CHAT, 'opencode', 1);
  assert.match(first, /say alpha/);
  assert.doesNotMatch(first, /say beta/);
  assert.match(await s.runner.summaryNote(CHAT, 'opencode'), /say beta/);
  assert.doesNotMatch(await s.runner.summaryNote(CHAT, 'opencode', -2), /say alpha/);
});

test('earlier turns that do not fit the model’s window are said in the sheet’s words, and nothing is switched', async (t) => {
  const s = setup(t);
  twoTurns(s);
  s.runner.windowOf = async () => 1_000;
  const r = await s.runner.perform(CHAT, restart(1));
  assert.equal(r.ready, false);
  assert.match(r.error, /^This chat is too long for .*\. Switch with a summary instead\.$/);
  assert.ok(r.error.length <= 72);
  assert.equal(s.chats.record(CHAT).segments.length, 1);
  assert.ok(s.events.some((e: any) => e.kind === 'toast' && e.level === 'error' && e.text === r.error));
});

test('a failure of the record that is not "too long" is the switch’s own failure, not said as a refusal', async (t) => {
  const s = setup(t);
  twoTurns(s);
  s.runner.workspace = async () => {
    throw new Error('git is gone');
  };
  await assert.rejects(s.runner.perform(CHAT, restart(1)), /git is gone/);
});
