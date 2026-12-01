// The seeds of the MoMo acceptance run (scripts/host-test/momoSeeds.mjs): the fake Gmail from the planted file, the scripted model, the notice ticker and the two gate cards, against a stand-in home (W: every failing call is logged and never stops the seeds).
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import seeds from '../scripts/host-test/momoSeeds.mjs';

afterEach(() => (mock.timers.reset(), mock.restoreAll()));

type Opts = {
  prefsFail?: boolean;
  noSeams?: boolean;
  tick?: () => any;
  card?: any;
  cardFails?: boolean;
  resumeFails?: boolean;
  firstRun?: () => any;
};

function home(o: Opts = {}) {
  const h: any = { provided: {}, resumed: [] as any[], seamsOn: !o.noSeams, model: null as any, gates: 0 };
  const gate = {
    taintFor: () => ({ toolResult: async () => undefined }),
    run: async (r: any, exec: () => unknown) => (
      exec(),
      r.chatId === 'momo-seed' ? (o.firstRun ? o.firstRun() : new Promise(() => undefined)) : { card: { id: 'card-1' }, pending: true }
    ),
    card: async () => {
      if (o.cardFails) throw new Error('read failed');
      return o.card;
    },
    resume: async (...a: any[]) => {
      h.resumed.push(a);
      if (o.resumeFails) throw new Error('resume failed');
      void a[2]();
    },
  };
  h.prefs = { change: async (p: any) => ((h.changed = p), o.prefsFail ? Promise.reject(new Error('prefs down')) : undefined) };
  h.provide = (k: string, v: any) => (h.provided[k] = v);
  h.service = (n: string) => (n === 'gate' ? gate : { setModel: (m: any) => (h.model = m), tick: o.tick ?? (async () => ({ did: true })) });
  if (!o.noSeams) h.seams = {};
  return h;
}
const dirWith = (mail?: unknown) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-seeds-'));
  if (mail) fs.writeFileSync(path.join(d, 'mail.json'), JSON.stringify(mail));
  return d;
};
const logOf = (d: string) => fs.readFileSync(path.join(d, 'seeds.log'), 'utf8');
const settle = () => new Promise((r) => setImmediate(r));

test('the planted mail is read through the fake Gmail; the model and the done-means check are scripted', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const d = dirWith([{ threadId: 't1', from: 'Bo <bo@x.com>', subject: 'S', body: 'B' }, { threadId: 't2' }]);
  const h = home();
  await seeds(h, { env: { MOMO_SEED_DIR: d } });
  assert.deepEqual(h.changed, { quietHours: null, brief: { zone: 'UTC' } });
  const g = await h.provided.google.reader();
  assert.deepEqual((await g.client.listThreads()).threadIds, ['t1', 't2']);
  assert.equal((await g.client.getMail('t1')).from, 'Bo <bo@x.com>');
  assert.equal((await g.client.getMail('t2')).subject, 'Subject t2');
  assert.equal((await g.client.getMail('t2')).body, 'Please confirm today.');
  assert.equal((await g.client.getMail('t2')).from, 'Ana <ana@acme.com>');
  assert.equal(await g.client.getMail('none'), null);
  assert.equal((await g.client.getThreadMeta('t1')).messages[0].id, 'm-t1');
  assert.deepEqual(await g.client.listEvents(), { events: [] });
  assert.equal(await g.client.calendarEtag(), 'e1');
  assert.equal((await h.provided.google.status()).kind, 'connected_read_only');
  assert.equal(JSON.parse(await h.model.complete()).verdict, 'tell_now');
  assert.equal(JSON.parse(await h.seams.askModel()).met, true);
  assert.match(logOf(d), /seeds: start[\s\S]*gate hang|seeds: ready/);
});

test('without a planted file, a seam table or a dir the env names, the seeds still finish; every failure is logged', async () => {
  const d = dirWith();
  const h = home({ prefsFail: true, noSeams: true, cardFails: false });
  h.service = (
    (orig) => (n: string) =>
      n === 'gate' ? Object.assign(orig(n), { taintFor: () => ({ toolResult: async () => Promise.reject(new Error('taint')) }) }) : orig(n)
  )(h.service);
  await seeds(h, { env: { MOMO_SEED_DIR: d } });
  const g = await h.provided.google.reader();
  assert.deepEqual((await g.client.listThreads()).threadIds, []);
  assert.match(logOf(d), /prefs: prefs down/);
  assert.match(logOf(d), /gate seed: taint/);
  assert.match(logOf(d), /gate hang seed: taint/);
  // no MOMO_SEED_DIR: the log goes to /tmp
  fs.rmSync('/tmp/seeds.log', { force: true });
  await seeds(home(), { env: {} });
  assert.ok(fs.existsSync('/tmp/seeds.log'));
  fs.rmSync('/tmp/seeds.log', { force: true });
});

test('the notice ticker runs once at a time and logs a result or a failure; a gate run that fails is logged', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const d = dirWith();
  let release: any;
  let n = 0;
  const h = home({
    tick: () => {
      const step = n++;
      if (step === 0) return new Promise((r) => (release = r));
      if (step === 1) return { decisions: 1 };
      if (step === 2) return null;
      throw new Error('tick down');
    },
    firstRun: () => Promise.reject(new Error('seed run failed')),
  });
  await seeds(h, { env: { MOMO_SEED_DIR: d } });
  mock.timers.tick(1000);
  mock.timers.tick(1000); // still busy: skipped
  assert.equal(n, 1);
  release({ did: true });
  await settle();
  for (let i = 0; i < 3; i++) mock.timers.tick(1000), await settle();
  assert.equal(n, 4);
  assert.match(logOf(d), /tick: \{"did":true\}/);
  assert.match(logOf(d), /tick: \{"decisions":1\}/);
  assert.match(logOf(d), /tick failed: tick down/);
  assert.match(logOf(d), /gate seed run: seed run failed/);
});

test('the hanging card: nothing happens until the owner allows it, then the action begins once; a failed read or resume is logged', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const d = dirWith();
  let status = 'pending';
  const h = home({});
  const gate = h.service('gate');
  gate.card = async () => (status === 'none' ? undefined : status === 'boom' ? Promise.reject(new Error('read failed')) : { status });
  await seeds(h, { env: { MOMO_SEED_DIR: d } });
  mock.timers.tick(500);
  await settle();
  assert.equal(h.resumed.length, 0);
  status = 'none';
  mock.timers.tick(500);
  await settle();
  status = 'boom';
  mock.timers.tick(500);
  await settle();
  assert.match(logOf(d), /gate hang resume: read failed/);
  status = 'allowed';
  mock.timers.tick(500);
  await settle();
  assert.equal(h.resumed.length, 1);
  assert.equal(h.resumed[0][0], 'card-1');
  mock.timers.tick(500);
  await settle();
  assert.equal(h.resumed.length, 1);
  assert.match(logOf(d), /hang: allowed, the action begins/);
});

test('a hanging card whose first call raised none is logged and not polled; one that resumes with an error is logged', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const d = dirWith();
  const h = home();
  const gate = h.service('gate');
  gate.run = async (r: any) => (r.chatId === 'momo-seed' ? new Promise(() => undefined) : { allowed: true });
  await seeds(h, { env: { MOMO_SEED_DIR: d } });
  assert.match(logOf(d), /hang: card undefined \(\{"allowed":true\}\)/);
  const d2 = dirWith();
  const h2 = home({ card: { status: 'allowed' }, resumeFails: true });
  const g2 = h2.service('gate');
  const run = g2.run;
  g2.run = async (r: any) => (r.chatId === 'momo-seed-hang' ? { card: { id: 'c' } } : run(r));
  await seeds(h2, { env: { MOMO_SEED_DIR: d2 } });
  mock.timers.tick(500);
  await settle();
  assert.match(logOf(d2), /hang: card c \(\{"card":\{"id":"c"\}\}\)/);
  assert.match(logOf(d2), /gate hang resume: resume failed/);
});
