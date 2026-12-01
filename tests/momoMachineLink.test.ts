// "Allow MoMo to use <machine>" in the main process (electron/host/momoMachineLink.cjs, #5474): the order of the steps across both Hosts and the relay, each failing step taking back the ones before it, Remove with a machine offline, and the link's secret never in a log, a file or an answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createMomoMachineLink } = require('../electron/host/momoMachineLink.cjs');

const SECRET = 'S'.repeat(43);
const LINK_RANDOM = 'L'.repeat(22);
const PINNED = 'c'.repeat(32);
const FP = 'f'.repeat(64);

type Step = string;

/** Two machines (Studio is MoMo's home, Mini the one to allow) behind fake Hosts and a fake relay lane; `fail` names a step that refuses. */
function world(
  t: any,
  o: { fail?: Step[]; codes?: Record<Step, string>; offline?: string[]; relay?: boolean; flag?: boolean; enrolled?: string[] } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-machine-link-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const steps: Step[] = [];
  const sent: any[] = [];
  const notes: string[] = [];
  const closed: string[] = [];
  const answer = (step: Step, value: unknown) => {
    steps.push(step);
    if (o.fail?.includes(step))
      return Promise.reject(Object.assign(new Error(`${step} refused: ${SECRET}`), { code: o.codes?.[step] ?? 'refused' }));
    return Promise.resolve(value);
  };
  const rows: Record<string, any> = { studio: { address: 'studio.local' }, mini: { address: 'mini.local' }, mac: { address: 'mac.local' } };
  const relayIds: Record<string, string> = {
    'studio.local': `h_${'H'.repeat(22)}`,
    'mini.local': `h_${'T'.repeat(22)}`,
    'mac.local': `h_${'M'.repeat(22)}`,
  };
  const enrolled = new Set(o.enrolled ?? ['studio.local', 'mini.local', 'mac.local']);
  const machines = {
    list: () => ({
      machines: [
        { id: 'studio', name: 'Studio' },
        { id: 'mini', name: 'Mac mini' },
        { id: 'mac', name: 'This Mac' },
      ],
    }),
    row: (id: string) => rows[id],
    session: async (id: string) => {
      if (o.offline?.includes(id)) throw new Error(`${id} is offline`);
      return {
        call: (method: string, params?: any) => {
          sent.push({ id, method, params });
          if (method === 'host.momoLink' && params.op === 'key') return answer('key', { publicKey: 'PUB' });
          if (method === 'host.challenge') return answer('challenge', { hostId: PINNED, nonce: 'n' });
          if (method === 'host.clientAdd') return answer('clientAdd', { fingerprint: FP });
          if (method === 'host.momoLink' && params.op === 'allow') return answer('allow', { allowed: true });
          if (method === 'host.momoLink' && params.op === 'disallow') return answer('disallow', { removed: true });
          if (method === 'host.clientRemove') return answer('clientRemove', { removed: true });
          throw new Error(`unexpected ${method}`);
        },
        close: () => void closed.push(id),
      };
    },
  };
  const lane = {
    whenOpen: async () => void steps.push('open'),
    request: (m: any) => {
      sent.push({ id: 'relay', method: m.t, params: m });
      return answer(m.t, { t: 'ok', op: m.t, link: m.link });
    },
  };
  const paths = { hostIdOf: (destination: string) => (enrolled.has(destination) ? relayIds[destination] : null), lane };
  let links = 0;
  const link = createMomoMachineLink({
    machines,
    relay: () => (o.relay === false ? null : paths),
    hello: async (s: any, method: string) => void steps.push(`hello ${method}`),
    dir,
    flagOn: () => o.flag !== false,
    // the first link is LINK_RANDOM, a later one another
    random: (n: number) => (n === 32 ? SECRET : links++ === 0 ? LINK_RANDOM : 'N'.repeat(22)),
    note: (context: string, error: any) => void notes.push(`${context}: ${error?.message}`),
  });
  const file = path.join(dir, 'momo-machine-links.json');
  const onDisk = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
  return { link, steps, sent, notes, closed, onDisk, rows, o };
}

const pair = { home: 'studio', target: 'mini' };

test('Allow reads the home’s key, adds the relay link, pins the target and gives it the key with the link, then tells the home; the secret goes only to the two Hosts', async (t) => {
  const w = world(t);
  assert.deepEqual(await w.link.allowMachine(pair), { allowed: true });
  assert.deepEqual(w.steps, [
    'open',
    'hello host.momoLink',
    'key',
    'homelink.add',
    'hello host.clientAdd',
    'challenge',
    'clientAdd',
    'allow',
  ]);
  const add = w.sent.find((s) => s.method === 'homelink.add').params;
  assert.deepEqual(add, { t: 'homelink.add', home: `h_${'H'.repeat(22)}`, target: `h_${'T'.repeat(22)}`, link: `p_${LINK_RANDOM}` });
  const clientAdd = w.sent.find((s) => s.method === 'host.clientAdd');
  assert.equal(clientAdd.id, 'mini');
  assert.deepEqual(clientAdd.params, {
    kind: 'home',
    publicKey: 'PUB',
    name: 'MoMo on Studio',
    link: { id: `p_${LINK_RANDOM}`, home: `h_${'H'.repeat(22)}`, secret: SECRET },
  });
  const allow = w.sent.find((s) => s.params?.op === 'allow');
  assert.equal(allow.id, 'studio');
  assert.deepEqual(allow.params.machine, {
    id: 'mini',
    name: 'Mac mini',
    link: `mhl1:p_${LINK_RANDOM}.h_${'H'.repeat(22)}.${SECRET}`,
    hostId: PINNED,
  });
  // the relay never sees the secret, and what is kept for Remove has none
  assert.ok(!JSON.stringify(w.sent.filter((s) => s.id === 'relay')).includes(SECRET));
  assert.ok(w.onDisk().includes(FP) && !w.onDisk().includes(SECRET));
  assert.deepEqual(w.closed.sort(), ['mini', 'studio']);
});

for (const [step, undone] of [
  ['key', []],
  ['homelink.add', []],
  ['challenge', ['homelink.remove']],
  ['clientAdd', ['homelink.remove']],
  ['allow', ['clientRemove', 'homelink.remove']],
] as const) {
  test(`a refused ${step} takes back the steps before it, and its words reach the caller without the secret`, async (t) => {
    const w = world(t, { fail: [step] });
    await assert.rejects(
      () => w.link.allowMachine(pair),
      (e: any) => {
        assert.match(e.message, new RegExp(`${step} refused`));
        assert.ok(!e.message.includes(SECRET), 'the secret is scrubbed');
        assert.equal(e.code, 'refused');
        return true;
      },
    );
    assert.deepEqual(
      w.steps.filter((s) => s === 'clientRemove' || s === 'homelink.remove'),
      undone,
    );
    if ((undone as readonly string[]).includes('clientRemove'))
      assert.equal(w.sent.find((s) => s.method === 'host.clientRemove').params.fingerprint, FP);
    assert.equal(w.onDisk(), '', 'nothing is kept for a link that was not made');
    assert.ok(!w.notes.join('\n').includes(SECRET));
  });
}

test('a rollback step that is refused itself is noted without the secret, and the refusal that started it is still the answer', async (t) => {
  const w = world(t, { fail: ['allow', 'clientRemove', 'homelink.remove'] });
  await assert.rejects(() => w.link.allowMachine(pair), /allow refused/);
  assert.equal(w.notes.length, 2);
  assert.match(w.notes[0]!, /^take MoMo’s key back from a machine: clientRemove refused/);
  assert.match(w.notes[1]!, /^take back MoMo’s relay link: homelink.remove refused/);
  assert.ok(!w.notes.join('\n').includes(SECRET));
});

test('Allow is refused before any step with the flag off, for the home itself, without a relay, or for a machine the relay does not know', async (t) => {
  const off = world(t, { flag: false });
  await assert.rejects(() => off.link.allowMachine(pair), /can’t use other machines/);
  const same = world(t);
  await assert.rejects(() => same.link.allowMachine({ home: 'studio', target: 'studio' }), /already runs on that machine/);
  const none = world(t, { relay: false });
  await assert.rejects(() => none.link.allowMachine(pair), /No relay is set up/);
  const unenrolled = world(t, { enrolled: ['studio.local'] });
  await assert.rejects(() => unenrolled.link.allowMachine(pair), /Mac mini isn’t reachable through the relay yet/);
  const unknown = world(t);
  await assert.rejects(() => unknown.link.allowMachine({ home: 'studio', target: 'gone' }), /that machine isn’t reachable/);
  for (const w of [off, same, none, unenrolled, unknown]) assert.deepEqual(w.sent, []);
});

test('a hello that fails closes its connection and takes nothing else', async (t) => {
  const w = world(t);
  const failing = createMomoMachineLink({
    machines: {
      list: () => ({ machines: [] }),
      row: (id: string) => w.rows[id],
      session: async (id: string) => ({ call: async () => ({}), close: () => void w.closed.push(id) }),
    },
    relay: () => ({ hostIdOf: () => 'h_x', lane: { whenOpen: async () => undefined, request: async () => ({}) } }),
    hello: async () => {
      throw new Error('Update that machine.');
    },
    dir: fs.mkdtempSync(path.join(os.tmpdir(), 'momo-machine-link-')),
    flagOn: () => true,
  });
  await assert.rejects(() => failing.allowMachine(pair), /Update that machine/);
  assert.deepEqual(w.closed, ['studio']);
});

test('Remove takes the machine from the home, the key from the target and the link from the relay, and forgets the link', async (t) => {
  const w = world(t);
  await w.link.allowMachine(pair);
  w.steps.length = 0;
  assert.deepEqual(await w.link.removeMachine(pair), { removed: true, unreached: [] });
  assert.deepEqual(
    w.steps.filter((s) => !s.startsWith('hello')),
    ['homelink.remove', 'disallow', 'clientRemove'],
  );
  assert.equal(w.sent.find((s) => s.method === 'homelink.remove').params.link, `p_${LINK_RANDOM}`);
  assert.equal(w.sent.find((s) => s.params?.op === 'disallow').params.id, 'mini');
  assert.doesNotMatch(w.onDisk(), /mini/);
});

test('Remove with the target offline still does the rest and names it; a link the relay did not let go of is kept and said, and the next Remove takes it', async (t) => {
  const w = world(t);
  await w.link.allowMachine(pair);
  w.o.offline = ['mini'];
  assert.deepEqual(await w.link.removeMachine(pair), { removed: true, unreached: ['Mac mini'] });
  assert.match(w.notes.join('\n'), /mini is offline/);
  assert.doesNotMatch(w.onDisk(), /mini/, 'the relay let go of the link: nothing is kept');

  w.o.offline = [];
  await w.link.allowMachine(pair);
  w.o.fail = ['homelink.remove'];
  await assert.rejects(() => w.link.removeMachine(pair), /homelink.remove refused/);
  assert.match(w.onDisk(), /mini/, 'kept: the relay still holds the link');
  // back: Remove again takes it away, the relay first
  w.o.fail = [];
  w.steps.length = 0;
  await w.link.removeMachine(pair);
  assert.deepEqual(
    w.steps.filter((s) => !s.startsWith('hello')),
    ['homelink.remove', 'disallow', 'clientRemove'],
  );
  assert.doesNotMatch(w.onDisk(), /mini/);
});

test('Remove of a machine that was never allowed from here tells the home only, and an offline home is named', async (t) => {
  const w = world(t, { offline: ['studio'] });
  assert.deepEqual(await w.link.removeMachine(pair), { removed: true, unreached: ['Studio'] });
  assert.match(w.notes.join('\n'), /studio is offline/);
  assert.deepEqual(w.sent, []);
});

test('an Allow and a Remove at once run one after the other', async (t) => {
  const w = world(t);
  await Promise.all([w.link.allowMachine(pair), w.link.removeMachine(pair)]);
  assert.deepEqual(
    w.steps.filter((s) => !s.startsWith('hello') && s !== 'open'),
    ['key', 'homelink.add', 'challenge', 'clientAdd', 'allow', 'homelink.remove', 'disallow', 'clientRemove'],
  );
});

test('allowing a machine again after MoMo moved cuts the old home’s link at the relay and its key on the machine first', async (t) => {
  const w = world(t);
  // allowed while MoMo lived on This Mac, then MoMo moved to Studio
  await w.link.allowMachine({ home: 'mac', target: 'mini' });
  w.steps.length = 0;
  w.sent.length = 0;
  await w.link.allowMachine(pair);
  const order = w.steps.filter((s) => !s.startsWith('hello') && s !== 'open');
  assert.deepEqual(order, ['homelink.remove', 'clientRemove', 'key', 'homelink.add', 'challenge', 'clientAdd', 'allow']);
  assert.equal(w.sent.find((s) => s.method === 'homelink.remove').params.link, `p_${LINK_RANDOM}`);
  assert.equal(w.sent.find((s) => s.method === 'host.clientRemove').id, 'mini');
  assert.equal(w.sent.find((s) => s.method === 'homelink.add').params.link, `p_${'N'.repeat(22)}`);
  // only the new home's link is kept
  assert.doesNotMatch(w.onDisk(), new RegExp(LINK_RANDOM));
  assert.match(w.onDisk(), /studio\\nmini/);
});

test('an old link the relay will not take back stops the new Allow, in words, with nothing new made', async (t) => {
  const w = world(t);
  await w.link.allowMachine({ home: 'mac', target: 'mini' });
  w.steps.length = 0;
  w.o.fail = ['homelink.remove'];
  w.o.codes = { 'homelink.remove': 'forbidden' };
  await assert.rejects(() => w.link.allowMachine(pair), /^Error: Only the Mac that added Mac mini can allow MoMo there\.$/);
  assert.deepEqual(
    w.steps.filter((s) => !s.startsWith('hello') && s !== 'open'),
    ['homelink.remove'],
  );
  assert.match(w.onDisk(), new RegExp(LINK_RANDOM), 'the old link is still kept, so a later Allow or Remove takes it back');
  // the machine refusing to drop the old key stops it too
  w.o.fail = ['clientRemove'];
  w.o.codes = {};
  w.steps.length = 0;
  await assert.rejects(() => w.link.allowMachine(pair), /Mac mini didn’t drop MoMo’s old key: clientRemove refused/);
  assert.ok(!w.steps.includes('homelink.add'));
});

for (const [code, words] of [
  ['unknown_host', 'That machine isn’t connected to your MoPilot account’s relay.'],
  ['forbidden', 'Only the Mac that added Mac mini can allow MoMo there.'],
  ['link_exists', 'MoMo already has a link to Mac mini. Remove it, then allow it again.'],
] as const)
  test(`the relay's ${code} is said in words on Allow`, async (t) => {
    const w = world(t, { fail: ['homelink.add'], codes: { 'homelink.add': code } });
    await assert.rejects(
      () => w.link.allowMachine(pair),
      (e: any) => e.message === words && e.code === code,
    );
  });

test('Remove that the relay refuses still takes the machine from the home and the key from it, keeps the link, and says why', async (t) => {
  const w = world(t);
  await w.link.allowMachine(pair);
  w.steps.length = 0;
  w.o.fail = ['homelink.remove'];
  w.o.codes = { 'homelink.remove': 'forbidden' };
  await assert.rejects(() => w.link.removeMachine(pair), /^Error: Only the Mac that added Mac mini can remove it from MoMo\.$/);
  assert.deepEqual(
    w.steps.filter((s) => !s.startsWith('hello')),
    ['homelink.remove', 'disallow', 'clientRemove'],
  );
  assert.match(w.onDisk(), /mini/);
  // a relay that cannot be asked at all is said too
  w.o.relay = false;
  await assert.rejects(() => w.link.removeMachine(pair), /No relay is set up/);
});
