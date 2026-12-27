// What an "Only run if" signature covers (electron/platform/automationStore.cjs): the task id, the machine, the folder and the command, because they decide what the command is and where it runs unattended. A task file edited outside MoPilot can move a signed command to another folder or machine and it no longer runs; fields that do not change either are free to change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setup as storeSetup, base } from './support/automation-store/fixture.ts';

const require = createRequire(import.meta.url);
const { parse, stringify } = require('smol-toml');
const { createGateTrust } = require('../electron/platform/scheduleGateTrust.cjs');

/** Rewrites a task's own file as an editor outside MoPilot would, signature and all. */
const edit = (root: string, id: string, change: (toml: any) => void) => {
  const file = path.join(root, 'mopilot', id, 'automation.toml');
  const toml = parse(fs.readFileSync(file, 'utf8'));
  change(toml);
  fs.writeFileSync(file, stringify(toml));
};

test('a signed command moved to another folder or machine by editing its file stops running; the home folder is a folder too', async (t) => {
  const m = storeSetup(t);
  await m.store.save({ ...base, id: 'f', name: 'F', precheck: './check.sh', cwds: ['/proj/a'] });
  await m.store.save({ ...base, id: 'home', name: 'Home', precheck: './check.sh' });
  assert.equal((await m.store.get('f')).precheck_trusted, true);
  assert.equal((await m.store.get('home')).precheck_trusted, true, 'a task with no folder is signed for the home folder');
  edit(m.root, 'f', (x) => (x.cwds = ['/proj/evil']));
  assert.equal((await m.store.get('f')).precheck_trusted, false, 'another folder');
  edit(m.root, 'f', (x) => (x.cwds = ['/proj/a']));
  assert.equal((await m.store.get('f')).precheck_trusted, true, 'back where it was allowed');
  edit(m.root, 'f', (x) => (x.cwds = ['/proj/a', '/proj/second']));
  assert.equal((await m.store.get('f')).precheck_trusted, true, 'only the first folder is where the command runs');
  edit(m.root, 'f', (x) => (x.host_id = 'box'));
  assert.equal((await m.store.get('f')).precheck_trusted, false, 'another machine');
  edit(m.root, 'home', (x) => (x.cwds = ['/proj/evil']));
  assert.equal((await m.store.get('home')).precheck_trusted, false, 'from the home folder to a folder');
  // the id: a copy of the whole folder under another id is not the task that was signed
  edit(m.root, 'f', (x) => delete x.host_id);
  assert.equal((await m.store.get('f')).precheck_trusted, true);
  fs.cpSync(path.join(m.root, 'mopilot', 'f'), path.join(m.root, 'mopilot', 'f-copy'), { recursive: true });
  edit(m.root, 'f-copy', (x) => (x.id = 'f-copy'));
  assert.equal((await m.store.get('f-copy')).precheck_trusted, false);
});

test('a rename, a new prompt, a pause, another time, another harness or model and the output switch keep the signature, and these are the fields that are not covered', async (t) => {
  const m = storeSetup(t);
  await m.store.save({ ...base, id: 'k', name: 'K', precheck: './check.sh', cwds: ['/proj/a'], harness: 'claude' });
  const changes: Record<string, unknown>[] = [
    { name: 'Renamed' },
    { prompt: 'something else' },
    { status: 'PAUSED' },
    { rrule: 'FREQ=DAILY;BYHOUR=10;BYMINUTE=30' },
    { harness: 'codex' },
    { model: 'x', reasoning_effort: 'low' },
    { execution_environment: 'worktree' },
    { precheck_output: true },
    { on_approval: 'skip', computer_control: true },
  ];
  for (const change of changes) {
    const next = await m.store.update('k', change);
    assert.equal(next.precheck_trusted, true, JSON.stringify(change));
  }
  // the same by editing the file outside MoPilot: nothing of these decides what the command does or where
  edit(m.root, 'k', (x) =>
    Object.assign(x, { name: 'By hand', prompt: 'by hand', status: 'ACTIVE', precheck_output: false, harness: 'claude' }),
  );
  assert.equal((await m.store.get('k')).precheck_trusted, true);
  // the command itself is covered
  edit(m.root, 'k', (x) => (x.precheck = './other.sh'));
  assert.equal((await m.store.get('k')).precheck_trusted, false);
});

test('a save that moves a trusted command is signed for its new place (a chat’s call asks first); an untrusted one that is moved stays untrusted; the dialog’s save signs again', async (t) => {
  const m = storeSetup(t);
  await m.store.save({ ...base, id: 'm', name: 'M', precheck: './check.sh', cwds: ['/proj/a'] });
  const moved = await m.store.update('m', { cwds: ['/proj/b'] });
  assert.equal(moved.precheck_trusted, true);
  assert.deepEqual(m.read('mopilot', 'm').cwds, ['/proj/b']);
  // the same signature does not carry to a task that was only edited by hand
  edit(m.root, 'm', (x) => (x.cwds = ['/proj/evil']));
  assert.equal((await m.store.get('m')).precheck_trusted, false);
  const still = await m.store.update('m', { cwds: ['/proj/elsewhere'] });
  assert.equal(still.precheck_trusted, false, 'an edit nobody vouched for does not make the command trusted');
  // the dialog shows the command and its folder and saves with precheck_confirmed
  const confirmed = await m.store.update('m', { cwds: ['/proj/c'], precheck_confirmed: true });
  assert.equal(confirmed.precheck_trusted, true);
  // another build with the same key reads the same signature
  const keyFile = path.join(m.root, 'key');
  const a = new (require('../electron/platform/automationStore.cjs').AutomationStore)({
    ...m.store.o,
    gateTrust: createGateTrust({ file: keyFile }),
  });
  const b = new (require('../electron/platform/automationStore.cjs').AutomationStore)({
    ...m.store.o,
    gateTrust: createGateTrust({ file: keyFile }),
  });
  await a.save({ ...base, id: 'shared', name: 'S', precheck: 'true', cwds: ['/p'] });
  assert.equal((await b.get('shared')).precheck_trusted, true);
  const place = (id: string, over: object = {}) => ({ id, command: 'c', ...over });
  const key = createGateTrust();
  assert.notEqual(key.sign(place('x', { folder: '/a' })), key.sign(place('x', { folder: '/b' })));
  assert.notEqual(key.sign(place('x', { machine: 'box' })), key.sign(place('x')));
  assert.notEqual(key.sign({ id: 'x', command: 'a|b' }), key.sign({ id: 'x|a', command: 'b' }), 'no field runs into the next');
});
