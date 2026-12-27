// A failed read of a Host's cards never ends a session a chat is using (only a Host that stops answering does), and the sessions tell the lane what it is used for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig } from './support/phone/host-rig.ts';
import { waitFor } from './support/waitFor.ts';
import { HEAL_AFTER_MS } from '../shared/remote/phoneHosts.mjs';

const MACHINE = 'ssh:box';
const PAIR = 'p_pair00001';
const reasons = (r: ReturnType<typeof rig>) => r.ended.length;

/** A phone with its session open, as a chat that is followed has it. */
async function opened(o: Parameters<typeof rig>[0]) {
  const r = rig(o);
  await r.phones.load();
  const session = await r.settle(r.phones.session(MACHINE));
  return { r, session };
}

test('an error the Host answered to the card read leaves the session open and marks the machine down', async () => {
  const { r, session } = await opened({ pending: () => ({ error: 'busy', code: 'boom' }) });
  assert.equal(await r.settle(r.phones.refresh(MACHINE)), false);
  assert.equal(session.state, 'open');
  assert.equal(reasons(r), 0, 'no chat is told its session ended');
  assert.equal(r.phones.link(MACHINE), 'down');
  assert.equal(await r.settle(r.phones.session(MACHINE)), session, 'the next use finds the same session');
});

test('a read that timed out on a lane that is up asks once more, briefly, and keeps the session when the Host answers', async () => {
  let asked = 0;
  const { r, session } = await opened({
    pending: () => (++asked === 1 ? 'silent' : { result: { cards: [], attention: [] } }),
    requestMs: 150,
    checkMs: 150,
  });
  asked = 0;
  assert.equal(await r.settle(r.phones.refresh(MACHINE)), false);
  assert.equal(session.state, 'open');
  assert.equal(reasons(r), 0);
  assert.equal(r.phones.link(MACHINE), 'down', 'still marked down, and tried again after the pause');
  assert.equal(asked, 2, 'the read, and one short question that is the same read');
});

test('a Host that answers neither the read nor the short question has its session closed, and the chats on it read again', async () => {
  const { r, session } = await opened({ pending: () => 'silent', requestMs: 150, checkMs: 150 });
  assert.equal(await r.settle(r.phones.refresh(MACHINE)), false);
  assert.equal(session.state, 'closed');
  assert.deepEqual(r.ended, [MACHINE]);
  assert.equal(r.phones.link(MACHINE), 'down');
});

test('a read that timed out while the lane is down asks nothing and leaves the session alone', async () => {
  const { r, session } = await opened({ pending: () => 'silent', requestMs: 150, checkMs: 150 });
  const reading = r.phones.refresh(MACHINE);
  await waitFor(() => (r.pump(), r.seen.at(-1)?.method === 'host.pending'), 'the read to be asked');
  r.cutLane();
  assert.equal(await r.settle(reading), false);
  assert.equal(r.seen.filter((m) => m.method === 'host.pending').length, 1, 'no second question');
  assert.equal(session.state, 'open', 'the lane’s own loss ends sessions, not a read');
});

test('a read cut by the lane being lost fails once, and closes nothing more', async () => {
  const { r } = await opened({ pending: () => 'silent' });
  const reading = r.phones.refresh(MACHINE);
  await waitFor(() => (r.pump(), r.seen.at(-1)?.method === 'host.pending'), 'the read to be asked');
  r.phones.laneLost('The relay connection was lost.');
  assert.equal(await r.settle(reading), false);
  assert.deepEqual(r.ended, [MACHINE], 'told once, by the loss');
  assert.equal(r.phones.link(MACHINE), 'down');
});

test('a session that could not be opened is cleaned up and the machine marked down', async () => {
  const r = rig({ challenge: () => ({ error: 'not you', code: 'wrong_host' }) });
  await r.phones.load();
  assert.equal(await r.settle(r.phones.refresh(MACHINE)), false);
  assert.equal(r.phones.link(MACHINE), 'down');
});

test('a read that fails after its Host was replaced changes nothing', async () => {
  const { r, session } = await opened({ pending: () => 'silent', requestMs: 150, checkMs: 150 });
  const reading = r.phones.refresh(MACHINE);
  await waitFor(() => (r.pump(), r.seen.at(-1)?.method === 'host.pending'), 'the read to be asked');
  r.replaceStoredHost();
  await r.phones.load();
  assert.equal(await r.settle(reading), false);
  assert.equal(session.state, 'open');
  assert.deepEqual(r.ended, []);
});

test('a Host replaced while the short question is out: the silence of the old one says nothing of the new', async () => {
  const { r } = await opened({ pending: () => 'silent', requestMs: 150, checkMs: 150 });
  const asked = () => r.seen.filter((m) => m.method === 'host.pending').length;
  const reading = r.phones.refresh(MACHINE);
  await waitFor(() => (r.pump(), asked() === 2), 'the short question');
  r.replaceStoredHost();
  await r.phones.load();
  assert.equal(await r.settle(reading), false);
  assert.notEqual(r.phones.link(MACHINE), 'down');
  assert.deepEqual(r.ended, [MACHINE], 'the session that stayed silent is closed all the same');
});

test('what is asked on a session whose lane is down is not handed to the lane, and ends at once with the reason', async () => {
  const { r, session } = await opened({});
  const before = r.seen.length;
  r.cutLane();
  await assert.rejects(session.pending(), /The relay is not connected/);
  r.pump();
  assert.equal(r.seen.length, before);
});

test('the sessions tell the lane what it is used for: being opened, requests owed an answer, screens that watch, and nothing once the sessions end', async () => {
  const r = rig();
  await r.phones.load();
  assert.equal(r.uses.length, 0);
  const stop = r.phones.watch(60_000);
  assert.deepEqual(r.uses.at(-1), { sessions: 0, owed: 0, watchers: 1 });
  await r.settle(r.phones.session(MACHINE));
  const seen = r.uses.map((u) => `${u.sessions}${u.owed > 0 ? '!' : ''}`);
  assert.ok(seen.includes('1'), 'a session opening counts at once');
  assert.ok(seen.includes('1!'), 'the challenge, the proof and the hello are owed answers');
  assert.deepEqual(r.uses.at(-1), { sessions: 1, owed: 0, watchers: 1 });
  stop();
  assert.deepEqual(r.uses.at(-1), { sessions: 1, owed: 0, watchers: 0 });
  r.phones.laneLost('The relay connection was lost.');
  assert.deepEqual(r.uses.at(-1), { sessions: 0, owed: 0, watchers: 0 });
  const before = r.uses.length;
  r.phones.laneLost('again');
  assert.equal(r.uses.length, before, 'nothing changed, nothing said');
});

test('a request the Host does not answer is owed until it times out, and a short question has its own limit', async () => {
  const { r, session } = await opened({ pending: () => 'silent', requestMs: 5000 });
  const asked = session.pending(120).then(
    () => null,
    (error: any) => error,
  );
  await waitFor(() => (r.pump(), r.uses.at(-1)?.owed === 1), 'the question to be owed');
  const error = await asked;
  assert.equal(error.code, 'timeout');
  assert.equal(r.uses.at(-1)?.owed, 0);
});

test('a session no chat is followed through does not count as a use of the lane, and counts again once a chat is', async () => {
  let followed = false;
  const r = rig({ holds: () => followed });
  await r.phones.load();
  await r.settle(r.phones.session(MACHINE));
  assert.equal(r.uses.at(-1)?.sessions, 0, 'a card read leaves a session that nothing needs');
  followed = true;
  r.phones.holdsChanged();
  assert.equal(r.uses.at(-1)?.sessions, 1);
  followed = false;
  r.phones.holdsChanged();
  assert.equal(r.uses.at(-1)?.sessions, 0);
});

test('a lane let go of for want of use ends its sessions without telling the chats', async () => {
  const { r, session } = await opened({});
  r.phones.laneIdle();
  assert.equal(session.state, 'closed');
  assert.deepEqual(r.ended, []);
});

test('two users of a machine whose session is opening share the one open, and a failed open is tried afresh by the next', async () => {
  const r = rig();
  await r.phones.load();
  const both = Promise.all([r.phones.session(MACHINE), r.phones.session(MACHINE)]);
  const [a, b] = await r.settle(both);
  assert.equal(a, b);
  assert.equal(r.seen.filter((m) => m.method === 'host.hello').length, 1, 'one hello, not a second that replaces the first');
  a.close('gone');
  assert.equal(await r.settle(r.phones.session(MACHINE)).then((s: unknown) => s !== a), true, 'a closed session is opened anew');
});

test('a machine the relay finds nobody at ends its session at once, and the chats followed through it hear of it', async () => {
  const { r, session } = await opened({});
  r.phones.absent('p_of_no_machine');
  assert.equal(session.state, 'open');
  r.phones.absent(PAIR);
  assert.equal(session.state, 'closed');
  assert.deepEqual(r.ended, [MACHINE]);
  r.phones.absent(PAIR);
  assert.equal(reasons(r), 1, 'a second word about it changes nothing');
});

test('a machine found down is read again as soon as the relay says that it is back; one that is up is left alone', async () => {
  let failing = true;
  let reads = 0;
  const { r } = await opened({
    pending: () => (reads++, failing ? { error: 'busy', code: 'boom' } : { result: { cards: [], attention: [] } }),
  });
  await r.settle(r.phones.refresh(MACHINE));
  assert.equal(r.phones.link(MACHINE), 'down');
  failing = false;
  const back = { ev: 'peer', pair: PAIR, online: true };
  r.phones.handleEvent({ ...back, pair: 'p_of_no_machine' });
  r.phones.handleEvent({ ...back, ev: 'pair.removed' });
  assert.equal(reads, 1);
  r.phones.handleEvent(back);
  await r.settle(waitFor(() => reads === 2 && r.phones.link(MACHINE) === 'up', 'the machine to be read again'));
  r.phones.handleEvent(back);
  assert.equal(reads, 2);
});

test('opening a session for a chat is what the phone knows of the machine from then on: away, then back, each told once', async () => {
  const r = rig();
  await r.phones.load();
  r.gone.value = true;
  const told = r.changes.length;
  await assert.rejects(r.settle(r.phones.session(MACHINE)), { code: 'unreachable', message: 'The machine is not connected to the relay.' });
  assert.equal(r.phones.link(MACHINE), 'down');
  assert.ok(r.changes.length > told, 'whoever waits for it is told');
  r.gone.value = false;
  await r.settle(r.phones.session(MACHINE));
  assert.equal(r.phones.link(MACHINE), 'up');
  const known = r.changes.length;
  await r.settle(r.phones.session(MACHINE));
  assert.equal(r.changes.length, known, 'a session that was open already is no news');
});

test('a lane that does not come up is the machine out of reach, and says nothing of how long the machine is away', async () => {
  let now = 1000;
  const o = {
    laneFails: true,
    timers: { setInterval: () => 0, clearInterval: () => undefined, now: () => now },
  };
  const r = rig(o);
  await r.phones.load();
  r.phones.macSays([MACHINE]);
  await assert.rejects(r.settle(r.phones.session(MACHINE)), { code: 'unreachable', message: 'no relay' });
  assert.equal(r.phones.link(MACHINE), 'down');
  now += HEAL_AFTER_MS * 2;
  await assert.rejects(r.settle(r.phones.session(MACHINE)), { code: 'unreachable' });
  assert.equal(await r.phones.heal(MACHINE), false, 'a phone without a connection does not enrol a machine again');
  assert.deepEqual(r.macCalls, []);
  // the lane is back and the machine is not: its time away begins now
  o.laneFails = false;
  r.gone.value = true;
  await assert.rejects(r.settle(r.phones.session(MACHINE)), { code: 'unreachable' });
  assert.equal(await r.phones.heal(MACHINE), false);
  now += HEAL_AFTER_MS;
  assert.equal(await r.phones.heal(MACHINE), true);
});

test('what the Host itself refuses keeps its code, and is no word on whether the machine can be reached', async () => {
  const r = rig({ challenge: () => ({ error: 'no', code: 'unknown_client' }) });
  await r.phones.load();
  await assert.rejects(r.settle(r.phones.session(MACHINE)), { code: 'unknown_client' });
  assert.equal(r.phones.link(MACHINE), 'unknown');
  await assert.rejects(r.settle(r.phones.session('ssh:none')), /machine connection changed/);
  assert.equal(r.phones.link('ssh:none'), 'unknown', 'a machine this phone is not enrolled with has no path to speak of');
});

test('the phone without its own way to the relay claims nothing about a machine: what it last said stands, and the path is down', async () => {
  const never = rig({ laneFails: true });
  await never.phones.load();
  assert.equal(await never.settle(never.phones.refresh(MACHINE)), false);
  assert.deepEqual([never.phones.reachable(MACHINE), never.phones.link(MACHINE)], [null, 'down']);

  const o = { laneFails: false };
  const r = rig(o);
  await r.phones.load();
  await r.settle(r.phones.session(MACHINE));
  assert.equal(r.phones.reachable(MACHINE), true);
  r.phones.background();
  o.laneFails = true;
  await assert.rejects(r.settle(r.phones.session(MACHINE)), { code: 'unreachable' });
  assert.deepEqual([r.phones.reachable(MACHINE), r.phones.link(MACHINE)], [true, 'down']);
  // a lane that works and a machine that is not there: now it is the machine
  o.laneFails = false;
  r.gone.value = true;
  await assert.rejects(r.settle(r.phones.session(MACHINE)), { code: 'unreachable' });
  assert.equal(r.phones.reachable(MACHINE), false);
});
