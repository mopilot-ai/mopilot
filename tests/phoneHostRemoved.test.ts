// A phone its Host removed (#5750): the relay link answers only `linkRemoved`, so the phone gives its relay pair back, tells the Mac, drops the record and never repairs it; a relay that does not take the pair is asked again; a refusal without that mark, or a session that merely went stale, is not taken as removal or repaired on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HEAL_AFTER_MS } from '../shared/remote/phoneHosts.mjs';
import { rig } from './support/phone/host-rig.ts';
import { waitFor } from './support/waitFor.ts';

const REMOVED = { error: 'This Mac removed this client.', code: 'unknown_client', details: { linkRemoved: true } };

const world = (o: Parameters<typeof rig>[0] = {}) => {
  const clock = { now: 1_000 };
  // the rig reads its options as it goes, so a test changes what the Host answers by changing them
  const r = rig(Object.assign(o, { timers: { setInterval: () => 0, clearInterval: () => undefined, now: () => clock.now } }));
  return { r, clock };
};
const read = async (r: ReturnType<typeof rig>) => {
  const ok = await r.settle(r.phones.refresh('ssh:box'));
  r.pump();
  return ok;
};
const enrolls = (r: ReturnType<typeof rig>) => r.macCalls.filter((c) => c[0] === 'enroll').length;

test('the removal heard on a connect: the relay pair is given back, the Mac told, the record dropped, and nothing repairs it', async () => {
  const { r, clock } = world({ challenge: () => REMOVED });
  await r.phones.load();
  r.phones.macSays(['ssh:box']);
  assert.equal(await read(r), false);
  assert.equal(r.phones.enrolled('ssh:box'), false);
  assert.equal(r.stored()['ssh:box'], undefined);
  assert.ok(r.requests.some((m) => m.t === 'host.revoke' && m.host === 'h_x'));
  assert.deepEqual(r.macCalls, [['forget', 'ssh:box']]);
  clock.now += HEAL_AFTER_MS;
  assert.equal(await r.phones.heal('ssh:box'), false);
  assert.equal(enrolls(r), 0);
});

test('a chat asking for the session hears it too', async () => {
  const { r } = world({ challenge: () => REMOVED });
  await r.phones.load();
  await assert.rejects(r.settle(r.phones.session('ssh:box')), { code: 'unknown_client' });
  assert.equal(r.phones.enrolled('ssh:box'), false);
  assert.deepEqual(r.macCalls, [['forget', 'ssh:box']]);
});

test('a relay that does not take the pair back keeps the record, is asked again at the next read, and nothing repairs it meanwhile', async () => {
  const o = { challenge: () => REMOVED, revokeFails: true };
  const { r, clock } = world(o);
  await r.phones.load();
  r.phones.macSays(['ssh:box']);
  assert.equal(await read(r), false);
  assert.equal(r.phones.enrolled('ssh:box'), true);
  clock.now += HEAL_AFTER_MS;
  assert.equal(await read(r), false);
  assert.equal(await r.phones.heal('ssh:box'), false);
  assert.equal(enrolls(r), 0);
  o.revokeFails = false;
  await read(r);
  assert.equal(r.phones.enrolled('ssh:box'), false);
});

test('an unknown client without the removal’s mark is a Host that lost it: the record stays and is repaired as before', async () => {
  const { r, clock } = world({ challenge: () => ({ error: 'Not paired.', code: 'unknown_client' }) });
  await r.phones.load();
  await read(r);
  assert.equal(r.phones.enrolled('ssh:box'), true);
  r.phones.macSays(['ssh:box']);
  clock.now += HEAL_AFTER_MS;
  assert.equal(await r.phones.heal('ssh:box'), true);
  await waitFor(() => (r.pump(), enrolls(r) === 1), 'the repair');
});

test('a read the Host answered with an error leaves the session open and repairs nothing until a new connect has failed', async () => {
  const o: { pending?: () => any } = {};
  const { r, clock } = world(o);
  await r.phones.load();
  assert.equal(await read(r), true);
  o.pending = () => ({ error: 'gone', code: 'refused' });
  assert.equal(await read(r), false);
  clock.now += HEAL_AFTER_MS;
  r.phones.macSays(['ssh:box']);
  assert.equal(await r.phones.heal('ssh:box'), false, 'the open session’s failure alone');
  assert.equal(enrolls(r), 0);
  // the session stays until the lane loses it; the next read connects anew, and that connect is what fails
  r.phones.laneLost('The relay connection was lost.');
  r.gone.value = true;
  await read(r);
  await waitFor(() => (r.pump(), enrolls(r) === 1), 'the repair after a new connect failed');
});

test('a repair on its way when the removal is heard is given up: its late enrollment is taken back', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const o: { challenge?: () => any; gate: Promise<void> } = { gate };
  const { r } = world(o);
  await r.phones.load();
  const setting = r.phones.setUp('ssh:box');
  await waitFor(() => enrolls(r) === 1, 'the repair under way');
  o.challenge = () => REMOVED;
  await read(r);
  release();
  await r.settle(setting);
  assert.equal(r.phones.enrolled('ssh:box'), false);
  assert.equal(r.phones.setupState('ssh:box'), 'idle');
});

test('the mark outlives the app: a phone started again on a removed record repairs nothing and finishes the removal, though the relay answer was lost', async () => {
  const o: { challenge: () => any; revokeFails: boolean } = { challenge: () => REMOVED, revokeFails: true };
  const { r, clock } = world(o);
  await r.phones.load();
  await read(r);
  assert.equal(r.stored()['ssh:box'].removed, true);
  // the app starts again: the record is read back from the vault, and the Host's link can no longer say anything
  o.challenge = () => ({ error: 'nothing', code: 'refused' });
  await r.phones.load();
  // and its relay lane with it: the removal opens one to give the pair back
  r.phones.background();
  r.phones.macSays(['ssh:box']);
  clock.now += HEAL_AFTER_MS;
  await assert.rejects(r.phones.session('ssh:box'), { code: 'unknown_client' });
  assert.equal(await read(r), false);
  assert.equal(await r.phones.heal('ssh:box'), false);
  assert.equal(enrolls(r), 0);
  o.revokeFails = false;
  await read(r);
  assert.equal(r.phones.enrolled('ssh:box'), false);
  assert.deepEqual(r.macCalls, [['forget', 'ssh:box']]);
});

test('a Host that cuts the stream it was talked on is connected to anew at the next read, so a removal is heard at once', async () => {
  const o: { challenge?: () => any } = {};
  const { r } = world(o);
  await r.phones.load();
  assert.equal(await read(r), true);
  // as retiring a link does: the open stream ends, the session stays, and only a new stream hears why
  o.challenge = () => REMOVED;
  r.hostResets();
  r.pump();
  assert.equal(await read(r), false);
  assert.equal(r.phones.enrolled('ssh:box'), false);
  assert.deepEqual(r.macCalls, [['forget', 'ssh:box']]);
});

test('a removal heard on an enrollment that was replaced meanwhile takes nothing from the new one', async () => {
  const { r } = world({ challenge: () => REMOVED });
  await r.phones.load();
  const reading = r.phones.refresh('ssh:box');
  // the record is replaced while the connect on the old one is still out
  await waitFor(() => r.connected(), 'the connect under way');
  r.stored()['ssh:box'] = { ...r.stored()['ssh:box'], hostId: 'h_new' };
  assert.equal(await r.settle(reading), false);
  assert.equal(r.stored()['ssh:box'].hostId, 'h_new');
  assert.equal(r.stored()['ssh:box'].removed, undefined);
  assert.equal(
    r.requests.some((m) => m.t === 'host.revoke'),
    false,
  );
});
