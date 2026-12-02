// The MoMo milestone's test-entry steps MO2t to MO10 (scripts/host-accept/milestones/momo.mjs), against a stand-in machine with two Hosts: the test entry's install, each step's pass and every refusal it reports (W: failing step, I: the stand-in's Hosts).
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { MOMO_TEST_STEPS } from '../scripts/host-accept/milestones/momo.mjs';
import { B_SOCK, ctxFor, momoWorld, quickWaits, type Over } from './helpers/momoWire.ts';

const run = (id: string, ctx: any) => (MOMO_TEST_STEPS as any[]).find((s) => s.id === id).run(ctx);
const homed = (over: Over = {}, shell?: (c: string, w: any) => string | undefined) => {
  const w = momoWorld(over, shell);
  Object.assign(w.hosts['/s'], { granted: true, home: { homeId: 'h', leaseEpoch: 1, state: 'running' } });
  Object.assign(w.hosts[B_SOCK], { granted: true, home: { homeId: 'host-b', leaseEpoch: 1, state: 'running' } });
  return w;
};
const fails = (id: string, over: Over, re: RegExp, shell?: (c: string, w: any) => string | undefined, state: Record<string, any> = {}) =>
  assert.rejects(run(id, ctxFor(homed(over, shell), state)), re);
beforeEach(() => quickWaits());
afterEach(() => mock.restoreAll());

test('the test entry is installed once: the repo files go up as one tar, the unit switches the service, the Host is waited for', async () => {
  let asked = 0;
  const w = homed({ 'host.momoStatus': () => (asked++ ? { home: {} } : Promise.reject(new Error('down'))) });
  const ctx = ctxFor(w, { testEntry: undefined });
  assert.match(await run('MO2t', ctx), /chat chat-1; reply .*turn key-accept0002 is settled/);
  assert.deepEqual(ctx.state.testEntry, { V: '/v/1', seedDir: '/d/momo-seed' });
  assert.match(await run('MO5a', ctx), /decision/);
  assert.equal(w.cmds.filter((c: string) => c.startsWith('tar -xzf')).length, 1);
  assert.ok(w.cmds.some((c: string) => c.includes('systemctl --user restart mopilot-host')));
  assert.ok(w.inputs.some((i: any) => Buffer.isBuffer(i) && i.length > 100));
});

test('MO2t: a chat with no id fails; a chat reported under chat.chatId is used', async () => {
  await fails('MO2t', { 'host.momoChat': () => ({}) }, /host.momoChat answered/);
  const ctx = ctxFor(homed({ 'host.momoChat': () => ({ chat: { chatId: 'c9' } }) }));
  assert.match(await run('MO2t', ctx), /chat c9/);
});

test('MO5a: a decision for the planted mail appears', async () => {
  assert.match(await run('MO5a', ctxFor(homed())), /1 decision\(s\)/);
});

test('MO5b: a task on a basic agent is refused with the reason; any other answer fails', async () => {
  assert.match(await run('MO5b', ctxFor(homed())), /create refused\): agents can't be limited/);
  const item = () => ({ item: { state: 'failed' }, message: "Basic agents can't be limited to asking first. Pick Claude Code or Codex." });
  assert.match(await run('MO5b', ctxFor(homed({ 'host.momoTasks': item }))), /task failed/);
  await fails('MO5b', { 'host.momoTasks': () => ({ code: 'refused', message: 'later' }) }, /momoTasks create on a basic agent answered/);
});

test('MO5c: the gate card is listed and approved; a refused approval or a card still waiting fails', async () => {
  assert.match(await run('MO5c', ctxFor(homed())), /card c-seed \(Send the seed message\) approved/);
  const noSummary = () => ({ cards: [{ id: 'c1', note: 'seed message' }] });
  assert.match(await run('MO5c', ctxFor(homed({ 'host.momoCards': noSummary }))), /card c1 \(\) approved/);
  await fails('MO5c', { 'host.momoLaneIntent': () => ({ ok: false }) }, /approval.send answered/);
  const w = homed({ 'host.momoLaneIntent': () => ({ ok: true }) });
  await assert.rejects(run('MO5c', ctxFor(w)), /the card is still waiting/);
  // a first read without cards, then the card, then an answer with no list at all
  let reads = 0;
  const flaky = () => (reads++ === 0 ? {} : reads === 3 ? {} : { cards: [{ id: 'c1', summary: 'seed message', status: 'sent' }] });
  assert.match(await run('MO5c', ctxFor(homed({ 'host.momoCards': flaky, 'host.momoLaneIntent': () => ({ ok: true }) }))), /card c1/);
});

test('MO9: a Host killed during an allowed action comes back with a cut-short row', async () => {
  const w = homed();
  const ctx = ctxFor(w);
  assert.match(await run('MO9', ctx), /Host pid 1 killed with SIGKILL .* pid 2 came back; row cutshort:1/);
  assert.equal((ctx.state as any).cutRow, 'cutshort:1');
  // a row that comes late, from a list that first has none
  const late = homed({ 'host.momoRows': (_p, h) => (h.polled++ ? { rows: h.rows } : {}) });
  late.hosts['/s'].polled = 0;
  assert.match(await run('MO9', ctxFor(late)), /cutshort:1/);
  // no card at first, and none listed after the restart
  let polls = 0;
  const gone: Over = { 'host.momoCards': (_p, h) => (h.rows[0].id === 'cutshort:1' ? {} : { cards: polls++ < 2 ? [] : h.cards }) };
  assert.match(await run('MO9', ctxFor(homed(gone))), /the card after: null/);
  await fails('MO9', { 'host.momoLaneIntent': () => ({ ok: false }) }, /approval.send answered/);
  await fails('MO9', { 'host.momoRows': () => ({ rows: [{ id: 'cutshort:2', text: 'fine' }] }) }, /does not say the action was cut short/);
});

const move = (extra: Over = {}, shell?: (c: string, w: any) => string | undefined) => {
  const w = homed(extra, shell);
  const ctx = ctxFor(w, { momoChatId: 'chat-1', since: '2026-11-23 10:00:00' });
  return { w, ctx };
};

test('MO8 and MO10: a move to a second Host completes, the old Host is fenced and the rows are readable', async () => {
  const { w, ctx } = move();
  assert.match(await run('MO8', ctx), /moved at epoch 2 through .*old home moved \(moved to accept-host-b\); refused on the old Host/);
  assert.match(
    await run('MO10', ctx),
    /1 row\(s\) written on the old Host are readable on the new one \(row-1\); the new home made its own chat chat-1/,
  );
  assert.ok(w.cmds.some((c: string) => c.includes('systemd-run --user --unit=momo-host-b-n')));
});

test('MO8: the pairing code is awaited, the old home may carry no moved-to name, a missing code or id fails', async () => {
  let greps = 0;
  const shell = (c: string) => (c.includes('grep -o "Pairing') && greps++ === 0 ? '' : undefined);
  const noName: Over = { 'host.momoStatus': (_p, h) => ({ home: h.moved ? { state: 'moved' } : h.home }) };
  const { ctx, w } = move(noName, shell);
  let after = 0;
  // the third session after the move (the turn's) fails with a bare string
  ctx.deps.authenticate = async () => {
    if (w.hosts['/s'].moved && ++after === 3) throw 'bare';
  };
  assert.match(await run('MO8', ctx), /old home moved; refused.*"turn":"refused : bare"/);
  const bare = ctxFor(homed(), { momoChatId: 'c', since: 's' }, { pairWith: async () => ({ hostId: '' }) });
  await assert.rejects(run('MO8', bare), /the second Host gave no host id/);
  await fails('MO8', { 'host.momoGrant': (_p, h) => ((h.granted = true), {}) }, /the second Host's grant/, undefined, { momoChatId: 'c' });
});

test('MO8: a move that does not finish, a wrong epoch, a Host that runs on and a Host that takes writes are refused', async () => {
  await assert.rejects(
    run(
      'MO8',
      move({
        'host.momoMove': (p, h) =>
          p.op === 'commit'
            ? Promise.reject(new Error('no'))
            : { targetKey: 'k', signKey: 's', sealed: 'x', bundleHash: 'h', home: { leaseEpoch: 1 } },
      }).ctx,
    ),
    /the move answered/,
  );
  await assert.rejects(
    run('MO8', move({ 'host.momoStatus': (_p, h, s) => ({ home: { ...h.home, leaseEpoch: s === '/s' ? 7 : 1 } }) }).ctx),
    /the new home runs at epoch/,
  );
  await assert.rejects(
    run(
      'MO8',
      move({
        'host.momoStatus': (_p, h, s) => ({ home: s === '/s' ? { state: 'running', leaseEpoch: 1 } : { state: 'moving', leaseEpoch: 1 } }),
      }).ctx,
    ),
    /the second Host after the move/,
  );
  await assert.rejects(
    run(
      'MO8',
      move({ 'host.momoStatus': (_p, h, s) => ({ home: s === '/s' ? { state: h.moved ? 'running' : 'running', leaseEpoch: 1 } : h.home }) })
        .ctx,
    ),
    /the old Host still says it runs|the new home runs/,
  );
  const open: Over = Object.fromEntries(
    ['host.momoLaneIntent', 'host.momoBriefNow', 'host.momoPrefs', 'host.momoChat', 'host.momoNotice', 'chat.send'].map((k) => [
      k,
      () => ({ ok: true }),
    ]),
  );
  await assert.rejects(run('MO8', move(open).ctx), /the old Host took a write after the move/);
  await assert.rejects(
    run('MO8', move({}, (c) => (c.includes('grep -c') ? '3\n' : undefined)).ctx),
    /3 line\(s\) "could not settle a Google revoke"/,
  );
  const rowsless = move({ 'host.momoRows': () => ({}) });
  assert.match(await run('MO8', rowsless.ctx), /moved at epoch 2/);
});

test('MO10: it needs the move, rows to carry and every row on the new Host; the new chat may be reported either way', async () => {
  await assert.rejects(run('MO10', ctxFor(homed())), /MO8 did not move the home/);
  const B = ctxFor(homed({ 'host.momoRows': () => ({}) }), { socket: B_SOCK });
  await assert.rejects(
    run('MO10', ctxFor(homed(), { moved: { B, rowsBefore: [{ id: 'a' }, { id: 'b' }] } })),
    /missing on the new one: a, b/,
  );
  await assert.rejects(run('MO10', ctxFor(homed(), { moved: { B: ctxFor(homed()), rowsBefore: [] } })), /no rows to carry/);
  await assert.rejects(
    run('MO10', ctxFor(homed(), { moved: { B: ctxFor(homed({ 'host.momoChat': () => ({}) })), rowsBefore: [{ id: 'row-1' }] } })),
    /made no chat/,
  );
  const viaChat = ctxFor(homed({ 'host.momoChat': () => ({ chat: { chatId: 'c7' } }) }));
  assert.match(await run('MO10', ctxFor(homed(), { moved: { B: viaChat, rowsBefore: [{ id: 'row-1' }] } })), /its own chat c7/);
});
