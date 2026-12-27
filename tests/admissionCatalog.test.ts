// What a basic harness offers new chats, kept by electron/harness/admission.cjs: the probe's session/new catalog, a
// check that opens no session keeping the last one, a chat's new session updating it, the permission rows its quirks
// map, an admission from before catalogs were kept being checked once more, and a refusal from another MoPilot
// version being checked again after an update.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeSpawn } from './support/electron-acp-fake.ts';

const require = createRequire(import.meta.url);
const { Admission, probe, binStamp } = require('../electron/harness/admission.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'admission-catalog-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const BIN = path.join(dir, 'fake-bin');
fs.writeFileSync(BIN, 'x');

const Q = (extra: any = {}) => ({
  label: 'Fake',
  bins: ['fake'],
  args: ['acp'],
  privacyDefaults: [],
  admission: { handshakeTimeoutMs: 1000 },
  ...extra,
});
const tools = { prepare: async () => ({ mcpServers: [] }), admission: async () => true, end: () => {} };
const MODEL = { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'a', options: [{ value: 'a', name: 'A' }] };
const MODES = { currentModeId: 'ask', availableModes: [{ id: 'ask', name: 'Ask' }] };

function admission(handlers: any, q: any = Q(), file = path.join(dir, `${Math.random().toString(36).slice(2)}.json`), extra: object = {}) {
  const s = fakeSpawn(handlers);
  const a = new Admission({
    ...extra,
    ids: ['x'],
    file,
    quirks: () => q,
    resolveBin: () => BIN,
    env: () => ({}),
    tools,
    dataDir: dir,
    spawnFn: s.spawnFn,
  });
  const heard: any[] = [];
  a.onChange((list: any[]) => heard.push(list[0]));
  return { a, s, heard, file };
}

test('probe: an admitted harness carries what its session/new offered; one that declares nothing carries none', async () => {
  const o = (handlers: any) => ({
    quirks: () => Q(),
    resolveBin: () => BIN,
    env: () => ({}),
    tools,
    dataDir: dir,
    spawnFn: fakeSpawn(handlers).spawnFn,
  });
  const r = await probe('x', o({ 'session/new': () => ({ sessionId: 's', configOptions: [MODEL], modes: MODES }) }));
  assert.deepEqual(r.catalog, { modes: MODES, configOptions: [MODEL] });
  assert.equal((await probe('x', o({ 'session/new': () => ({ sessionId: 's' }) }))).catalog, null);
  // a modes object without its list is not a catalog
  assert.equal((await probe('x', o({ 'session/new': () => ({ sessionId: 's', modes: { currentModeId: 'a' } }) }))).catalog, null);
});

test('Admission: the catalog and the quirks permission rows are listed; a check that opens no session keeps the last catalog', async () => {
  let signedOut = false;
  const { a } = admission(
    {
      'session/new': () => {
        if (signedOut) throw Object.assign(new Error('Not logged in'), { code: -32000 });
        return { sessionId: 's', configOptions: [MODEL] };
      },
    },
    Q({ permissionModes: { plan: 'read-only' }, authMethods: [] }),
  );
  await a.check('x');
  assert.deepEqual(a.list()[0].catalog, { modes: null, configOptions: [MODEL], audio: false });
  assert.deepEqual(a.list()[0].permissionModes, { plan: 'read-only' });
  signedOut = true;
  await a.check('x');
  assert.equal(a.list()[0].state, 'signin');
  assert.deepEqual(a.list()[0].catalog, { modes: null, configOptions: [MODEL], audio: false });
});

test('Admission.noteCatalog: a new session updates it once and tells the windows; nothing, the same, or an unknown harness is ignored', async () => {
  const { a, heard, file } = admission({ 'session/new': () => ({ sessionId: 's', configOptions: [MODEL] }) });
  await a.check('x');
  const n = heard.length;
  a.noteCatalog('x', null);
  a.noteCatalog('x', { modes: null, configOptions: [MODEL] });
  a.noteCatalog('y', { modes: MODES, configOptions: null });
  assert.equal(heard.length, n);
  const next = { modes: null, configOptions: [{ ...MODEL, currentValue: 'b' }] };
  a.noteCatalog('x', next);
  assert.equal(heard.length, n + 1);
  assert.deepEqual(heard.at(-1).catalog, { ...next, audio: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).x.catalog, next);
});

test('Admission.notePlan: the plan a sign-in named shows while signed in, survives a check, and is dropped by the next sign-in that names none', async () => {
  let signedOut = false;
  const { a, heard, file } = admission({
    'session/new': () => {
      if (signedOut) throw new Error('Not logged in');
      return { sessionId: 's' };
    },
  });
  await a.check('x');
  a.notePlan('nope', 'Free');
  assert.equal(a.list()[0].plan, undefined, 'an unchecked harness keeps none');
  const n = heard.length;
  a.notePlan('x', 'Antigravity Starter Quota');
  a.notePlan('x', 'Antigravity Starter Quota');
  assert.equal(heard.length, n + 1, 'the same plan is not heard twice');
  assert.equal(a.list()[0].plan, 'Antigravity Starter Quota');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).x.plan, 'Antigravity Starter Quota');
  await a.check('x');
  assert.equal(a.list()[0].plan, 'Antigravity Starter Quota', 'a check keeps it');
  signedOut = true;
  await a.check('x');
  assert.equal(a.list()[0].plan, undefined, 'signed out, it says no plan');
  signedOut = false;
  await a.check('x');
  a.notePlan('x', null);
  assert.equal(a.list()[0].plan, undefined);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).x.plan, undefined);
});

test('Admission: the plan every session/new names is kept with the harness, and a later check that names none keeps it', async () => {
  let named = true;
  const { a } = admission({
    'session/new': () => ({
      sessionId: 's',
      ...(named ? { _meta: { antigravity: { tier: { name: 'Antigravity Starter Quota' } } } } : {}),
    }),
  });
  await a.check('x');
  assert.equal(a.list()[0].plan, 'Antigravity Starter Quota');
  named = false;
  await a.check('x');
  assert.equal(a.list()[0].plan, 'Antigravity Starter Quota');
});

test('Admission.noteCatalog: the plan a chat session names is kept; none named leaves the plan as it was', async () => {
  const { a } = admission({ 'session/new': () => ({ sessionId: 's' }) });
  await a.check('x');
  a.noteCatalog('x', null, 'Antigravity Starter Quota');
  assert.equal(a.list()[0].plan, 'Antigravity Starter Quota');
  a.noteCatalog('x', null, null);
  assert.equal(a.list()[0].plan, 'Antigravity Starter Quota');
});

test('Admission: an admission cached before catalogs were kept is checked once more; a missing binary lists none', async () => {
  const file = path.join(dir, 'legacy.json');
  fs.writeFileSync(file, JSON.stringify({ x: { state: 'admitted', reason: null, version: '1', stamp: binStamp(BIN) } }));
  const { a, s } = admission(
    { 'session/new': () => ({ sessionId: 's' }) },
    Q({ plan: { mode: 'x#plan' }, anchors: { 'x#plan': 'readOnly' } }),
    file,
  );
  assert.equal(a.list()[0].state, 'checking');
  assert.equal(a.list()[0].catalog, null);
  // the name of its plan mode, for what a switch in Plan lands on there, is known before any check
  assert.equal(a.list()[0].planMode, 'x#plan');
  await a.refresh();
  assert.equal(s.calls.length, 1);
  // checked: its catalog (none) is known now, so no further check
  assert.equal(a.list()[0].state, 'admitted');
  assert.equal(a.list()[0].planMode, 'x#plan');
  await a.refresh();
  assert.equal(s.calls.length, 1);
  const gone = new Admission({ ids: ['x'], file, quirks: () => null, resolveBin: () => null, env: () => ({}), tools, dataDir: dir });
  assert.deepEqual([gone.list()[0].state, gone.list()[0].catalog, gone.list()[0].permissionModes], ['missing', null, {}]);
});

test('Admission: a refusal made by another MoPilot version is checked again once; one made by this version is kept', async () => {
  const file = path.join(dir, 'refused.json');
  // what 0.4.91 kept for opencode 2.4.2, which quit on the log level spelling those quirks passed
  const refused = { state: 'unsupported', reason: 'Fake quit unexpectedly.', version: null, stamp: binStamp(BIN), app: '0.4.91' };
  const kept = () => JSON.parse(fs.readFileSync(file, 'utf8')).x;
  for (const [saved, app, probes] of [
    [refused, '0.4.91', 0],
    [refused, '0.4.92', 1],
    [{ ...refused, app: undefined }, '0.4.92', 1],
    [{ ...refused, state: 'signin', reason: 'Sign in to Fake first' }, '0.4.92', 0],
    [{ ...refused, state: 'admitted', reason: null, catalog: null }, '0.4.92', 0],
  ] as const) {
    fs.writeFileSync(file, JSON.stringify({ x: saved }));
    const { a, s } = admission({ 'session/new': () => ({ sessionId: 's' }) }, Q(), file, { appVersion: app });
    assert.equal(a.list()[0].state, probes ? 'checking' : saved.state, `${saved.state} from ${saved.app} under ${app}`);
    await a.refresh();
    assert.equal(s.calls.length, probes);
    if (!probes) continue;
    assert.deepEqual([a.list()[0].state, kept().app], ['admitted', app]);
    // checked under this version now: no further check until the next one
    await a.refresh();
    assert.equal(s.calls.length, 1);
  }
  // a harness this version still refuses keeps its refusal, and is not checked again at every launch
  fs.writeFileSync(file, JSON.stringify({ x: { ...refused, app: '0.4.90' } }));
  const { a, s } = admission({ initialize: () => ({ protocolVersion: 2 }) }, Q(), file, { appVersion: '0.4.92' });
  await a.refresh();
  assert.deepEqual([s.calls.length, a.list()[0].state, kept().app], [1, 'unsupported', '0.4.92']);
  const again = admission({}, Q(), file, { appVersion: '0.4.92' });
  await again.a.refresh();
  assert.deepEqual([again.s.calls.length, again.a.list()[0].state], [0, 'unsupported']);
});

test('Admission.noteCatalog: a cached entry without a catalog takes the first one a session shows', () => {
  const file = path.join(dir, 'legacy-note.json');
  fs.writeFileSync(file, JSON.stringify({ x: { state: 'admitted', reason: null, version: '1', stamp: binStamp(BIN) } }));
  const { a, heard } = admission({}, Q(), file);
  a.noteCatalog('x', { modes: MODES, configOptions: null });
  assert.deepEqual(heard.at(-1).catalog, { modes: MODES, configOptions: null });
  assert.equal(a.list()[0].state, 'admitted');
});

test('audio-capable harnesses offer an audio first message even without a model or mode catalog', async () => {
  const { a } = admission({
    initialize: () => ({ protocolVersion: 1, agentCapabilities: { promptCapabilities: { audio: true } } }),
    'session/new': () => ({ sessionId: 's' }),
  });
  await a.check('x');
  assert.deepEqual(a.list()[0].catalog, { modes: null, configOptions: null, audio: true });
});
