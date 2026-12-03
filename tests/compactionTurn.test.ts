// A finished turn whose only work was a compaction (an ACP chat's /compact): the divider is its outcome, never folded away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render, setStore, flush, T, user, reply, turn, view } from './support/thread-view/fixture.ts';

const compacted = { id: 'c1', type: 'contextCompaction', trigger: 'manual' };
const thought = { id: 'r1', type: 'reasoning', summary: [], content: [] };

test('after /compact the divider is in view under the command, with no "Worked for" row hiding it', async () => {
  const t1 = turn('t1', [user('u1', '/compact'), thought, compacted]);
  setStore({ threads: { [T]: { id: T, cwd: '/repo' } }, runtime: { [T]: { loaded: true, turns: [t1] } } });
  const v = await render(view());
  await flush();
  assert.equal(v.$('.compaction-divider .divider-label')!.textContent!.trim(), 'Context compacted');
  assert.equal(v.$('.worked-for'), null);
  await v.unmount();
});

test('a compaction in the middle of other work still folds with it', async () => {
  const command = { id: 'x1', type: 'commandExecution', command: 'ls', status: 'completed', commandActions: [] };
  const t1 = turn('t1', [user('u1', 'go'), command, compacted, reply('a1', 'Done.')]);
  setStore({ threads: { [T]: { id: T, cwd: '/repo' } }, runtime: { [T]: { loaded: true, turns: [t1] } } });
  const v = await render(view());
  await flush();
  assert.ok(v.$('.worked-for'));
  assert.equal(v.$('.compaction-divider'), null);
  await v.unmount();
});

test('a compaction that failed says why under the command, with the compaction icon', async () => {
  const note = { id: 'k1', type: 'statusNote', kind: 'compaction', text: 'Couldn’t compact: Nothing to compact yet' };
  const t1 = turn('t1', [user('u1', '/compact'), note]);
  setStore({ threads: { [T]: { id: T, cwd: '/repo' } }, runtime: { [T]: { loaded: true, turns: [t1] } } });
  const v = await render(view());
  await flush();
  const row = v.$('.status-note.compaction')!;
  assert.equal(row.textContent!.trim(), note.text);
  assert.ok(row.querySelector('.step-icon svg[class*="minimize"]'));
  await v.unmount();
});

test('a turn that compacted and then answered keeps its "Worked for" row', async () => {
  const t1 = turn('t1', [user('u1', 'go'), { ...compacted, trigger: 'auto' }, reply('a1', 'Done.')]);
  setStore({ threads: { [T]: { id: T, cwd: '/repo' } }, runtime: { [T]: { loaded: true, turns: [t1] } } });
  const v = await render(view());
  await flush();
  assert.ok(v.$('.worked-for'));
  assert.equal(v.$('.compaction-divider'), null);
  await v.unmount();
});
