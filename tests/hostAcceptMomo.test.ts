// The MoMo milestone's steps MO1 to MO7 and the milestone list (scripts/host-accept/milestones/momo.mjs, index.mjs), against a stand-in Host: each step's pass, its skip and every refusal it reports (W: failing step, B: the milestone list).
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { MILESTONES, isMilestone, milestoneSteps } from '../scripts/host-accept/milestones/index.mjs';
import { MOMO_STEPS, MOMO_TEST_STEPS } from '../scripts/host-accept/milestones/momo.mjs';
import { ctxFor, momoWorld, quickWaits, type Over } from './helpers/momoWire.ts';

const run = (id: string, ctx: any) => ([...MOMO_STEPS, ...MOMO_TEST_STEPS] as any[]).find((s) => s.id === id).run(ctx);
const homed = (over: Over = {}) => {
  const w = momoWorld(over);
  Object.assign(w.hosts['/s'], { granted: true, home: { homeId: 'h', leaseEpoch: 1, state: 'running' } });
  return w;
};
const fails = (id: string, over: Over, re: RegExp, fresh = false) =>
  assert.rejects(run(id, ctxFor(fresh ? momoWorld(over) : homed(over))), re);
beforeEach(() => quickWaits());
afterEach(() => mock.restoreAll());

test('B: the MOMO milestone lists its steps after the base run', () => {
  assert.equal(isMilestone('MOMO'), true);
  assert.equal(MILESTONES.MOMO.length, MOMO_STEPS.length + MOMO_TEST_STEPS.length);
  assert.equal(milestoneSteps('MOMO').at(-1)!.id, 'MO10');
});

test('MO1: no grant is unknown, then grant and start make a running home; every wrong answer is named', async () => {
  const w = momoWorld();
  assert.match(await run('MO1', ctxFor(w)), /running at epoch 1/);
  await fails('MO1', { 'host.momoStatus': () => ({ home: { state: 'running' } }) }, /without a grant answered: null/, true);
  // a refusal that is no Error (the connection layer threw a bare string) is read as its own text
  const w2 = momoWorld();
  let first = true;
  await assert.rejects(
    run('MO1', ctxFor(w2, {}, { authenticate: async () => (first ? ((first = false), Promise.reject('plain text')) : undefined) })),
    /answered: plain text/,
  );
  await fails('MO1', { 'host.momoGrant': () => ({}) }, /momoGrant answered/, true);
  await fails('MO1', { 'host.momoHomeStart': () => ({}) }, /home start answered/, true);
  await fails(
    'MO1',
    { 'host.momoStatus': (_p, h) => (h.granted ? { home: { state: 'stopped' } } : Promise.reject(new Error('Unknown request'))) },
    /status after start/,
    true,
  );
});

test('MO2: the chat is made and a turn ends; a machine without Claude Code skips; other refusals fail', async () => {
  const w = momoWorld();
  assert.match(await run('MO2', ctxFor(w)), /chat chat-1; turn key-accept0001 is unknown; the stream ended with/);
  assert.match(await run('MO2', ctxFor(momoWorld({ 'host.momoChat': () => ({ chat: { chatId: 'chat-2' } }) }))), /chat chat-2/);
  // a send that throws a bare string (the connection layer's tap), read as its own text
  const tap = (dir: string, msg: any) => {
    if (dir === 'out' && msg.method === 'chat.send') throw 'bare';
  };
  await assert.rejects(run('MO2', { ...ctxFor(momoWorld()), trace: { tapFor: () => tap } }), /chat.send on MoMo's chat refused: bare/);
  const gone = (m: string) => () => Promise.reject(new Error(m));
  assert.match(
    (await run('MO2', ctxFor(momoWorld({ 'host.momoChat': gone('Claude Code is not installed') })))).skip,
    /no signed-in Claude Code/,
  );
  // the same refusal as a bare string
  let first = true;
  const bare = ctxFor(
    momoWorld(),
    {},
    { authenticate: async () => (first ? ((first = false), Promise.reject('not signed in')) : undefined) },
  );
  assert.match((await run('MO2', bare)).skip, /not signed in/);
  assert.match(
    (await run('MO2', ctxFor(momoWorld({ 'chat.send': gone('Claude Code is not signed in') })))).skip,
    /no signed-in Claude Code/,
  );
  await fails('MO2', { 'host.momoChat': gone('boom') }, /momoChat refused Claude Code: boom/);
  await fails('MO2', { 'host.momoChat': () => ({}) }, /momoChat answered/);
  await fails('MO2', { 'chat.send': gone('boom') }, /chat.send on MoMo's chat refused: boom/);
});

test('MO3: the brief runs and the status changes; a refused brief fails', async () => {
  assert.match(await run('MO3', ctxFor(homed())), /brief answered .*status changed/);
  const noDaily: Over = { 'host.momoStatus': (_p, h) => ({ home: h.home, n: h.briefed && h.polls++ >= 1 }) };
  assert.match(await run('MO3', ctxFor(homed(noDaily))), /status changed \(\{"home"/);
  await fails('MO3', { 'host.momoBriefNow': () => Promise.reject(new Error('no scheduler')) }, /momoBriefNow refused: no scheduler/);
  let calls = 0;
  const bare = ctxFor(homed(), {}, { authenticate: async () => (++calls === 2 ? Promise.reject('no scheduler') : undefined) });
  await assert.rejects(run('MO3', bare), /refused: no scheduler/);
});

test('MO4: the reads are served; one that is refused is named', async () => {
  assert.equal(await run('MO4', ctxFor(momoWorld())), '5 reads served');
  await fails('MO4', { 'host.momoRules': () => Promise.reject(new Error('nope')) }, /host.momoRules refused: nope/);
});

test('MO6 and MO7: a move is fenced and cancelled, a stuck one is reclaimed at a higher epoch', async () => {
  const w = momoWorld();
  const ctx = ctxFor(w);
  await run('MO1', ctx);
  assert.match(await run('MO6', ctx), /Cancel put epoch 1 back to running/);
  assert.match(await run('MO7', ctx), /running at epoch 2/);
  await fails('MO6', { 'host.momoStatus': () => ({ home: { state: 'running', leaseEpoch: 1 } }) }, /status during a move/);
  await fails('MO7', { 'host.momoStatus': () => ({ home: { state: 'running', leaseEpoch: 1 } }) }, /after Reclaim/);
  await fails('MO6', { 'host.momoStatus': () => ({ home: { state: 'moving' } }) }, /after Cancel/);
});
