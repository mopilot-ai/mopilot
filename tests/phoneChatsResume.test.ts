// A machine chat read again (shared/remote/phoneChats.mjs): the Host is asked only for what came after what the phone holds, one read at a time, and a chat that was left stays as it was read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhoneHostError } from '../shared/remote/phoneHost.mjs';
import { waitFor } from './support/waitFor.ts';
import { done, durable, hello, rig, said, start, step, words } from './support/phone/host-chats.ts';

/** The Host goes on from the revision it was asked for: no snapshot, then what came after. */
const on = (rev: number, o: object = {}) => hello({ rev, snapshot: null, ...o });
const texts = (snap: any) => [...snap.history, ...snap.items].map((i: any) => i.text ?? i.content?.[0]?.text ?? i.command);

test('a second read asks for what came after the first and puts it where it belongs', async () => {
  const answers = [[hello()], [on(6), durable(4, start('t2', 'more')), durable(5, step('t2', 'c1')), durable(6, said('t2', 'so far'))]];
  const r = rig({ frames: () => answers.shift()! });
  await r.chats.follow('m1', 'c1');
  const snap = await r.chats.follow('m1', 'c1');
  assert.deepEqual(r.asked(), [
    { chatId: 'c1', epoch: 0 },
    { chatId: 'c1', epoch: 4, fromRev: 3, generation: 'g1' },
  ]);
  assert.deepEqual(texts(snap), ['hi', 'hello', 'more', 'run c1', 'so far']);
  assert.deepEqual([snap.rev, snap.liveTurn.id], [6, 't2']);
  r.push(durable(7, done('t2')));
  assert.equal(r.emitted.at(-1).status, 'completed', 'and it is followed again');
});

test('words under way go on after a short break: what the Host still names of a long message is joined to what the phone has', async () => {
  const long = Array.from({ length: 60 }, (_, i) => `word${i} `).join('');
  const inflight = (text: string, truncated: boolean) => ({
    inFlightEphemeral: [{ key: 'k1', deltas: [{ turnId: 't2', text }], truncated }],
  });
  let answer: any[] = [hello()];
  const r = rig({ frames: () => answer });
  await r.chats.follow('m1', 'c1');
  r.push(durable(4, start('t2', 'write')));
  r.push(words('k1', long.slice(0, 300)));
  // the Host names only the end of it
  answer = [on(4, inflight(long.slice(200), true))];
  assert.equal(texts(await r.chats.follow('m1', 'c1')).at(-1), long, 'nothing of it is lost or said twice');
  // it is all there: taken as it is
  answer = [on(4, inflight(`${long}and`, false))];
  assert.equal(texts(await r.chats.follow('m1', 'c1')).at(-1), `${long}and`);
  // the words in between are gone: a mark stands for them until the message is finished
  answer = [on(4, inflight('the very last words of this message', true))];
  assert.equal(texts(await r.chats.follow('m1', 'c1')).at(-1), `${long}and\n\n…\n\nthe very last words of this message`);
  r.push(durable(5, said('t2', 'The whole message.'), { promotes: 'k1' }));
  assert.deepEqual(r.emitted.at(-1).items, [{ id: 'a-t2-0', type: 'agentMessage', text: 'The whole message.' }]);
  // a phone that opens the chat now has nothing of the start
  const fresh = rig({ frames: [hello(inflight('its last words', true))] });
  assert.equal(texts(await fresh.chats.follow('m1', 'c1')).at(-1), '…\n\nits last words');
});

test('the message finished while the phone was away is there once, and one that was taken back is gone', async () => {
  const answers = [[hello()], [on(5), durable(5, said('t2', 'half and the rest'), { promotes: 'k1' })], [on(5)]];
  const r = rig({ frames: () => answers.shift()! });
  await r.chats.follow('m1', 'c1');
  r.push(durable(4, start('t2', 'write')));
  r.push(words('k1', 'half'));
  assert.deepEqual(texts(await r.chats.follow('m1', 'c1')).slice(-2), ['write', 'half and the rest']);
  r.push(words('k2', ' and more'));
  assert.deepEqual(texts(await r.chats.follow('m1', 'c1')).slice(-2), ['write', 'half and the rest'], 'the Host names no words under way');
});

test('a Host that cannot go on from there gives the whole chat: with its answer, or asked again without a revision', async () => {
  const whole = hello({ rev: 2, generation: 'g2', snapshot: { rev: 2, items: [start('n1', 'new'), said('n1', 'numbering')] } });
  const refusal = () => {
    throw new PhoneHostError('refused', 'That resume point names no valid stream.');
  };
  // the snapshot comes at once; the Host's tail lost a revision; it names another numbering and no snapshot; it refuses; a frame no app can read stood in the way
  const cases: [string, (() => any[])[], number][] = [
    ['a snapshot', [() => [whole]], 2],
    ['a hole', [() => [on(6), durable(5, said('t1', 'x')), durable(6, done('t1'))], () => [whole]], 3],
    ['another numbering', [() => [on(3, { generation: 'g2' })], () => [whole]], 3],
    ['a refusal', [refusal, () => [whole]], 3],
    ['an unreadable frame', [() => [on(4), { t: 'durable', seq: 4, rev: 4, item: 7 }], () => [whole]], 3],
  ];
  for (const [name, then, subscribes] of cases) {
    const answers = [() => [hello()], ...then];
    const r = rig({ frames: () => answers.shift()!() });
    await r.chats.follow('m1', 'c1');
    const snap = await r.chats.follow('m1', 'c1');
    assert.deepEqual(texts(snap), ['new', 'numbering'], name);
    assert.equal(r.asked().length, subscribes, name);
    assert.deepEqual(r.asked()[1].fromRev, 3, name);
    if (subscribes === 3) assert.equal('fromRev' in r.asked()[2], false, name);
  }
});

test('a Host that names no numbering is read whole every time', async () => {
  const r = rig({ frames: [hello({ generation: undefined })] });
  await r.chats.follow('m1', 'c1');
  assert.equal((await r.chats.follow('m1', 'c1')).history.length, 2);
  assert.ok(r.asked().every((p) => !('fromRev' in p)));
});

test('a connection that goes in the middle of a read costs nothing of what is held', async () => {
  let away = false;
  const r = rig({
    subscribe: () => {
      if (away) throw new PhoneHostError('timeout', 'The Host did not answer.');
    },
    frames: (p) => (p.fromRev === undefined ? [hello()] : [on(4), durable(4, start('t2', 'more'))]),
  });
  await r.chats.follow('m1', 'c1');
  away = true;
  await assert.rejects(r.chats.follow('m1', 'c1'), /did not answer/);
  assert.equal(r.asked().length, 2, 'the whole chat is not asked for on a dead connection');
  away = false;
  assert.deepEqual(texts(await r.chats.follow('m1', 'c1')), ['hi', 'hello', 'more']);
  assert.equal(r.asked().at(-1).fromRev, 3);
});

test('what happens while a long history is paged in comes after it', async () => {
  const lines = [start('t1', 'first'), said('t1', 'one'), done('t1')].map((i) => JSON.stringify(i));
  const r = rig({
    frames: [hello({ snapshot: { rev: 3, items: [], paged: true } })],
    history: () => {
      r.push(durable(4, start('t2', 'later')));
      r.push(words('k1', 'now'));
      return { generation: 'g1', rev: 3, chunk: lines.join('\n'), next: null };
    },
  });
  const snap = await r.chats.follow('m1', 'c1');
  assert.deepEqual(texts(snap), ['first', 'one', 'later', 'now']);
  assert.deepEqual(r.emitted, [], 'it is in the answer, not told besides');
});

test('one read at a time: a second one waits for the first, also when that one fails, and then asks only for the rest', async () => {
  const gates: ((frames: any[]) => void)[] = [];
  const r = rig({ frames: () => new Promise<any[]>((resolve) => gates.push(resolve)) });
  const first = r.chats.follow('m1', 'c1');
  const second = r.chats.follow('m1', 'c1');
  await waitFor(() => gates.length === 1);
  gates[0]([hello()]);
  assert.equal((await first).rev, 3);
  await waitFor(() => gates.length === 2);
  assert.equal(r.asked()[1].fromRev, 3);
  gates[1]([on(4), durable(4, start('t2', 'more'))]);
  assert.equal((await second).rev, 4);
  const failing = r.chats.follow('m1', 'c1');
  const after = r.chats.follow('m1', 'c1');
  await waitFor(() => gates.length === 3);
  gates[2]([]);
  await waitFor(() => gates.length === 4);
  gates[3]([]);
  await assert.rejects(failing, /no state/);
  await waitFor(() => gates.length === 5);
  gates[4]([on(4)]);
  assert.equal((await after).rev, 4);
});

test('a stream the Host closes while the chat is read is not taken for a followed one', async () => {
  const answers = [[hello()], [hello()]];
  const r = rig({ frames: () => answers.shift()! });
  const push = r.session.subscribe;
  r.session.subscribe = async (p: any) => {
    const reply = await push(p);
    if (r.asked().length === 1) r.chats.onEvent('m1', { event: 'closed', chatId: 'c1', reason: 'overflow' });
    return reply;
  };
  await assert.rejects(r.chats.follow('m1', 'c1'), /changed while it was read/);
  assert.equal(r.chats.holds('m1'), false);
  assert.equal((await r.chats.follow('m1', 'c1')).rev, 3);
  assert.equal(r.chats.holds('m1'), true);
});

test('a chat that was left stays as it was read, takes in what still comes, tells nobody, and opens again with only the rest', async () => {
  const answers = [[hello()], [on(5), durable(5, said('t2', 'on it'))]];
  const r = rig({ frames: () => answers.shift()! });
  await r.chats.follow('m1', 'c1');
  r.chats.unfollow('c1');
  r.push(durable(4, start('t2', 'while away')));
  assert.deepEqual(r.emitted, []);
  assert.deepEqual([r.chats.followed(), r.chats.holds('m1')], [[], false]);
  const snap = await r.chats.follow('m1', 'c1');
  assert.equal(r.asked()[1].fromRev, 4);
  assert.deepEqual(texts(snap), ['hi', 'hello', 'while away', 'on it']);
});

test('a chat left while it is read is not followed when the read ends; one opened again meanwhile is', async () => {
  const gates: ((frames: any[]) => void)[] = [];
  const r = rig({ frames: () => new Promise<any[]>((resolve) => gates.push(resolve)) });
  const left = r.chats.follow('m1', 'c1');
  await waitFor(() => gates.length === 1);
  r.chats.unfollow('c1');
  gates[0]([hello()]);
  await left;
  assert.equal(r.chats.holds('m1'), false, 'nothing holds the machine for a chat nobody looks at');
  const again = r.chats.follow('m1', 'c1');
  await waitFor(() => gates.length === 2);
  gates[1]([on(3)]);
  await again;
  assert.equal(r.chats.holds('m1'), true);
});

test('the four chats left last are kept, a followed one always; giving a machine up lets go of all of its chats', async () => {
  const r = rig({ frames: (p) => (p.fromRev === undefined ? [hello()] : [on(3)]) });
  await r.chats.follow('m1', 'open');
  const ids = ['a', 'b', 'c', 'd', 'e'];
  for (const id of ids) {
    await r.chats.follow('m1', id);
    r.chats.unfollow(id);
  }
  const whole = async (id: string) => (await r.chats.follow('m1', id), r.chats.unfollow(id), !('fromRev' in r.asked().at(-1)));
  assert.equal(await whole('b'), false);
  assert.equal(await whole('a'), true, 'the one left longest ago is read whole again');
  assert.equal(await whole('open'), false);
  r.chats.forget('m2');
  assert.equal(await whole('open'), false);
  r.chats.forget('m1');
  assert.equal(await whole('open'), true);
});
