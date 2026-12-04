// Lock Screen triage of the Mac's own chats (#6151): the sealed card of a "needs you" push, and the answer a phone sends from the notification.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { symlinkSync, writeFileSync } from 'node:fs';
import { CARD_MAX_AGE_MS, createCardPush, detailText } from '../shared/remote/cardPush.mjs';
import { parseParams } from '../shared/remote/schema.mjs';
import { chatRef } from '../shared/remote/ref.mjs';
import { acpFormCardId } from '../shared/panelCardIds.mjs';
import { fakeSafe, fs, prim, tempDir } from './support/remoteKit.ts';

const require = createRequire(import.meta.url);
const { createLockScreen, phonePush } = require('../electron/app/lockScreen.cjs');
const { versionOf } = require('../electron/capabilities/browser/chromePanelEpoch.cjs');
const { PushCardKeys } = require('../electron/remote/pushCardKeys.cjs');
const { createPushBridge } = require('../electron/remote/pushBridge.cjs');
const methods = require('../electron/remote/methods/lockScreen.cjs');
const cards = createCardPush(prim);
const codex = (command: unknown, more: object = {}) => ({
  id: 1,
  method: 'item/commandExecution/requestApproval',
  params: { command, ...more },
});
const claude = (toolName: string, input: object, more: object = {}) => ({
  id: 'cperm-1',
  method: 'claude/permission',
  params: { toolName, input, ...more },
});

/* -- the push and the answer ---------------------------------------- */

function macRig(
  approvals: any[],
  o: {
    flag?: boolean;
    device?: any;
    questions?: any[];
    reachable?: boolean;
    folder?: string;
  } = {},
) {
  const key = new Uint8Array(32).fill(9);
  const state = new Map([['chat-1', { approvals, questions: o.questions ?? [] }]]);
  const device = { pairId: 'p1', lockAllow: true, ...(o.device ?? {}) };
  const clock = { now: 1_900_000_000_000 };
  const acked: any[] = [];
  const live: any = {
    controller: {
      state: {
        all: () => [...state.keys()],
        get: (id: string) => state.get(id),
      },
    },
    remote: {
      devices: { byPair: (p: string) => (p === 'p1' ? device : null) },
      pushCards: {
        keyFor: (p: string) => (p === 'p1' ? key : null),
        ack: (...a: any[]) => void acked.push(a),
      },
    },
  };
  const flag = { on: o.flag ?? true };
  const lock = createLockScreen({
    live,
    agentOf: () => 'Codex',
    reachable: () => o.reachable ?? true,
    machineName: () => 'Studio Mac',
    enabled: () => flag.on,
    prim,
    cwdOf: async () => o.folder ?? '/w',
    now: () => clock.now,
  });
  // each card's banner was raised, as the notifier does
  for (const approval of approvals) lock.raised('chat-1', String(approval.id));
  const ref = chatRef('p1', 'chat-1');
  const open = (sealed: string) => cards.open({ sealed, ref, keys: [key] })!;
  const answers: any[] = [];
  const svc: any = {
    pushSettings: { lockScreen: lock },
    assertPaired: () => {},
    ops: { answer: async (a: any) => (answers.push(a), true) },
  };
  const answer = (requestId: string, decision = 'allow') =>
    methods['push.card.answer'](svc, { pairId: 'p1' }, { ref, requestId, decision });
  return {
    lock,
    live,
    device,
    flag,
    ref,
    open,
    state,
    svc,
    answers,
    answer,
    acked,
    clock,
  };
}

test('the push names the card by its version, with text only where the phone’s details switch is on', () => {
  const approval = codex(['git', 'status']);
  const r = macRig([approval]);
  const banner = {
    pairId: 'p1',
    ref: r.ref,
    chatId: 'chat-1',
    cardId: '1',
    chatTitle: 'Fix flaky login',
  };
  const bare = r.open(r.lock.seal(banner)!);
  assert.equal(bare.requestId, versionOf(r.live.controller.state, 'chat-1', approval));
  assert.deepEqual(Object.keys(bare.card), ['at']);
  assert.equal(r.open(r.lock.seal({ ...banner, titles: true })!).card.title, 'Fix flaky login');
  r.device.pushDetails = true;
  const full = r.open(r.lock.seal(banner)!).card;
  assert.deepEqual(detailText(full), {
    title: 'Fix flaky login',
    body: 'Codex wants to run a command\ngit status · Studio Mac',
  });
  assert.equal(r.lock.seal({ ...banner, cardId: 'answered-meanwhile' }), null, 'the push goes as before');
  assert.equal(r.lock.seal({ ...banner, cardId: acpFormCardId('q1') }), null, 'no such form is waiting');
  r.state.get('chat-1')!.questions = [{ id: 'q1', status: 'pending' }];
  // a question form has no approval: the card is named by its banner id
  const form = r.open(r.lock.seal({ ...banner, cardId: acpFormCardId('q1') })!);
  assert.deepEqual([form.requestId, form.card.question], [acpFormCardId('q1'), true]);
  assert.equal(r.lock.seal({ ...banner, cardId: undefined }), null);
  assert.equal(r.lock.seal({ ...banner, pairId: 'p2' }), null);
  r.flag.on = false;
  assert.equal(r.lock.seal(banner), null);
});

test('a lock-screen answer applies to that card version once; a tap tried again hears the same', async () => {
  const approval = codex(['git', 'status']);
  const r = macRig([approval]);
  const version = versionOf(r.live.controller.state, 'chat-1', approval);
  assert.deepEqual(await r.answer(version), { outcome: 'allowed' });
  assert.deepEqual(r.answers, [{ chatId: 'chat-1', approvalId: 1, choice: 'once', version }]);
  r.state.get('chat-1')!.approvals = [];
  assert.deepEqual(await r.answer(version), { outcome: 'allowed' }, 'the retry of the same tap');
  assert.deepEqual(await r.answer(version, 'deny'), { outcome: 'answered' });
  // a harness that reuses an id: the new card is not the one the notification named
  r.state.get('chat-1')!.approvals = [codex(['rm', '-rf', '/'])];
  assert.deepEqual(await r.answer(version, 'deny'), { outcome: 'answered' });
  assert.equal(r.answers.length, 1);
});

test('held cards, questions and a phone the Mac keeps from answering need the app; a card taken meanwhile is answered elsewhere', async () => {
  const held = claude('Bash', { command: 'rm -rf x' });
  const r = macRig([held], { questions: [{ id: 'q1', status: 'pending' }] });
  const version = versionOf(r.live.controller.state, 'chat-1', held);
  assert.deepEqual(await r.answer(version), { outcome: 'app' });
  assert.deepEqual(await r.answer(acpFormCardId('q1')), { outcome: 'app' });
  assert.deepEqual(await r.answer(version, 'deny'), { outcome: 'denied' });
  r.device.lockAllow = false;
  assert.deepEqual(await r.answer(version, 'deny'), { outcome: 'denied' }, 'remembered');
  const off = macRig([codex('ls')], { device: { lockAllow: false } });
  assert.deepEqual(await off.answer(versionOf(off.live.controller.state, 'chat-1', off.state.get('chat-1')!.approvals[0])), {
    outcome: 'app',
  });
  const gone = macRig([codex('ls')]);
  gone.svc.ops.answer = async () => false;
  assert.deepEqual(await gone.answer(versionOf(gone.live.controller.state, 'chat-1', gone.state.get('chat-1')!.approvals[0])), {
    outcome: 'answered',
  });
  const hidden = macRig([codex('ls')], { reachable: false });
  assert.deepEqual(await hidden.answer('whatever'), { outcome: 'answered' });
  const removed = macRig([codex('ls')]);
  removed.svc.assertPaired = () => {
    throw new Error('This device is no longer paired.');
  };
  await assert.rejects(removed.answer(versionOf(removed.live.controller.state, 'chat-1', removed.state.get('chat-1')!.approvals[0])));
  assert.equal(removed.answers.length, 0);
});

test('many answers are remembered only up to a bound', async () => {
  const r = macRig([]);
  r.svc.pushSettings.lockScreen = {
    enabled: () => true,
    find: (_p: string, _r: string, id: string) => ({
      allow: 'once',
      chatId: id,
    }),
    mayAct: () => true,
  };
  for (let i = 0; i < 101; i++) await r.answer(`v${i}`);
  await r.answer('v100');
  await r.answer('v0');
  assert.equal(r.answers.length, 102);
});

test('the methods are refused with the flag off or on a build without them; an ack reaches the keys', async () => {
  const r = macRig([]);
  assert.deepEqual(await methods['push.cardKey.ack'](r.svc, { pairId: 'p1' }, { kid: 'a'.repeat(16) }), { stored: true });
  assert.deepEqual(r.acked, [['p1', 'a'.repeat(16)]]);
  r.flag.on = false;
  await assert.rejects(r.answer('v'), /does not take answers/);
  await assert.rejects(methods['push.cardKey.ack']({}, { pairId: 'p1' }, { kid: 'x' }), /does not take answers/);
});

test('the phone’s params are checked', () => {
  const ref = chatRef('p', 'c');
  assert.deepEqual(
    parseParams('push.card.answer', {
      ref,
      requestId: 'v',
      decision: 'deny',
      extra: 1,
    }),
    {
      ref,
      requestId: 'v',
      decision: 'deny',
    },
  );
  for (const bad of [
    { ref: 'short', requestId: 'v', decision: 'allow' },
    { ref, requestId: '', decision: 'allow' },
    { ref, requestId: 'x'.repeat(129), decision: 'allow' },
    { ref, requestId: 'v', decision: 'always' },
    { ref: 1, requestId: 'v', decision: 'allow' },
  ])
    assert.throws(() => parseParams('push.card.answer', bad));
  assert.deepEqual(parseParams('push.cardKey.ack', { kid: '0'.repeat(16) }), {
    kid: '0'.repeat(16),
  });
  assert.throws(() => parseParams('push.cardKey.ack', { kid: 'nope' }));
  assert.throws(() => parseParams('push.cardKey.ack', {}));
});

test('the bridge puts the card in place of the title for "needs you" only, and keeps the title when there is none', () => {
  const sent: any[] = [];
  const asked: any[] = [];
  let mode: 'card' | 'none' | 'throw' = 'card';
  const remote: any = {
    devices: { list: () => [{ pairId: 'p1' }] },
    pushTitles: {
      enabled: true,
      seal: () => 'title-blob',
      sealBody: () => null,
    },
    pushRequest: (r: any) => (sent.push(r), Promise.resolve('sent')),
  };
  const noted: any[] = [];
  const bridge = createPushBridge({
    remote: () => remote,
    getKinds: () => ({ turn: true }),
    onNeed: (chatId: string, cardId?: string) => {
      noted.push([chatId, cardId]);
      if (mode === 'throw') throw new Error('boom');
    },
    lockCard: (o: any) => {
      asked.push(o);
      if (mode === 'throw') throw new Error('boom');
      return mode === 'card' ? 'card-blob' : null;
    },
  });
  const need = {
    kind: 'approval',
    chatId: 'c',
    needs: true,
    chatTitle: 'T',
    cardId: '4',
  };
  bridge.onBanner(need);
  assert.equal(sent[0].sealed, 'card-blob');
  assert.deepEqual(asked[0], {
    pairId: 'p1',
    ref: chatRef('p1', 'c'),
    chatId: 'c',
    cardId: '4',
    chatTitle: 'T',
    titles: true,
  });
  mode = 'none';
  bridge.onBanner(need);
  mode = 'throw';
  bridge.onBanner(need);
  bridge.onBanner({ kind: 'turn', chatId: 'c', needs: false, chatTitle: 'T' });
  assert.deepEqual(
    sent.slice(1).map((r) => r.sealed),
    ['title-blob', 'title-blob', 'title-blob'],
  );
  assert.equal(asked.length, 3, 'never for a finished chat');
  assert.deepEqual(
    noted,
    [
      ['c', '4'],
      ['c', '4'],
      ['c', '4'],
    ],
    'each card that starts waiting is noted, never a finished chat',
  );
  remote.pushTitles = null;
  const plain = createPushBridge({
    remote: () => remote,
    getKinds: () => ({}),
  });
  plain.onBanner(need);
  assert.equal(sent.at(-1).sealed, undefined);
});

test('defaults: the flag, the app’s primitives and clock; a chat with no state, and saved keys missing a part', async () => {
  const live: any = { controller: { state: { all: () => ['chat-1'], get: () => undefined } } };
  const lock = createLockScreen({ live, agentOf: () => 'a', reachable: () => true, machineName: () => 'm', cwdOf: async () => null });
  assert.equal(lock.enabled(), false, 'the flag ships off');
  assert.equal(await lock.find('p1', chatRef('p1', 'chat-1'), 'v'), null);
  assert.equal(lock.seal({ pairId: 'p1', ref: 'r', chatId: 'chat-1', cardId: '1' }), null);
  const on = createLockScreen({
    live: {
      controller: { state: { all: () => [], get: () => ({ questions: [{ id: 'q', status: 'pending' }] }) } },
      remote: { devices: { byPair: () => ({}) }, pushCards: { keyFor: () => new Uint8Array(32) } },
    },
    agentOf: () => 'a',
    reachable: () => true,
    cwdOf: async () => null,
    enabled: () => true,
  });
  assert.ok(on.seal({ pairId: 'p1', ref: 'r', chatId: 'chat-1', cardId: acpFormCardId('q') }));
  const safe = fakeSafe();
  const file = join(tempDir(), 'push-cards.key');
  const half = { kid: 'a'.repeat(16), at: 1 };
  const whole = { kid: 'c'.repeat(16), key: 'd'.repeat(64), at: 1 };
  for (const value of [
    { v: 1 },
    { v: 1, pairs: { p1: { use: half, next: { key: 'b'.repeat(64), at: 1 } }, p2: null } },
    { v: 1, pairs: { p1: { use: null, next: whole } } },
  ]) {
    await fs.writeFile(file, safe.encryptString(JSON.stringify(value)).toString('base64'));
    const sent: any[] = [];
    const keys = new PushCardKeys({
      file,
      safe,
      fs,
      channel: { send: async (_p: string, m: any) => void sent.push(m), onMessage: () => () => {} },
      devices: { list: () => [{ pairId: 'p1' }], onChange: () => () => {} },
      enabled: () => true,
    });
    await keys.refresh();
    assert.equal(sent.length, 1, 'a fresh key replaces what could not be read, and a saved pending key goes again');
    assert.equal(keys.keyFor('p1'), null);
    await keys.refresh();
    keys.stop();
  }
});

test('a phone is told of the notification methods only while the Mac takes answers from notifications', () => {
  const { RemoteService } = require('../electron/remote/service.cjs');
  const phone = { kind: 'phone', pairId: 'p', follows: new Set() };
  const flag = { on: false };
  const svc = new RemoteService({ ops: {}, pushSettings: { lockScreen: { enabled: () => flag.on } } });
  const listed = () => svc.methodsFor(phone).filter((m: string) => m.startsWith('push.card'));
  assert.deepEqual(listed(), []);
  assert.deepEqual(
    new RemoteService({ ops: {} }).methodsFor(phone).filter((m: string) => m.startsWith('push.card')),
    [],
  );
  flag.on = true;
  assert.deepEqual(listed(), ['push.cardKey.ack', 'push.card.answer']);
});

test('the Mac refuses a card told of more than a day ago or never, and a phone not turned on for it', async () => {
  const r = macRig([codex('ls')]);
  const version = versionOf(r.live.controller.state, 'chat-1', r.state.get('chat-1')!.approvals[0]);
  r.clock.now += CARD_MAX_AGE_MS + 2000;
  // told again by a later push: the day runs from the first telling
  r.lock.raised('chat-1', '1');
  assert.ok(r.lock.seal({ pairId: 'p1', ref: r.ref, chatId: 'chat-1', cardId: '1' }));
  assert.deepEqual(await r.answer(version), { outcome: 'app' });
  assert.deepEqual(await r.answer(version, 'deny'), { outcome: 'app' });
  assert.equal(r.answers.length, 0);
  const silent = macRig([]);
  const later = codex('ls');
  silent.state.get('chat-1')!.approvals = [later];
  silent.lock.raised('chat-1', undefined);
  silent.lock.raised('chat-1', 'not-there');
  assert.deepEqual(await silent.answer(versionOf(silent.live.controller.state, 'chat-1', later)), { outcome: 'app' }, 'never told');
  // a push alone tells it too
  assert.ok(silent.lock.seal({ pairId: 'p1', ref: silent.ref, chatId: 'chat-1', cardId: '1' }));
  assert.deepEqual(await silent.answer(versionOf(silent.live.controller.state, 'chat-1', later)), { outcome: 'allowed' });
  for (const device of [{ lockAllow: undefined }, { lockAllow: false }]) {
    const off = macRig([codex('ls')], { device });
    const v = versionOf(off.live.controller.state, 'chat-1', off.state.get('chat-1')!.approvals[0]);
    assert.deepEqual(await off.answer(v), { outcome: 'app' }, 'off until the Mac turns it on');
  }
  const quiet = macRig([codex('ls')], { flag: false });
  quiet.flag.on = true;
  assert.deepEqual(await quiet.answer(versionOf(quiet.live.controller.state, 'chat-1', quiet.state.get('chat-1')!.approvals[0])), {
    outcome: 'app',
  });
});

test('only so many first tellings are remembered, and a card answered while the folder is read is answered elsewhere', async () => {
  const many = Array.from({ length: 501 }, (_, i) => ({ ...codex('ls'), id: i + 1 }));
  const r = macRig(many);
  const version = (i: number) => versionOf(r.live.controller.state, 'chat-1', many[i]);
  assert.deepEqual(await r.answer(version(0)), { outcome: 'app' });
  assert.deepEqual(await r.answer(version(500)), { outcome: 'allowed' });
  const racing = macRig([codex('ls')]);
  const card = racing.state.get('chat-1')!.approvals[0];
  const v = versionOf(racing.live.controller.state, 'chat-1', card);
  const asked = racing.answer(v);
  racing.state.get('chat-1')!.approvals = [];
  assert.deepEqual(await asked, { outcome: 'answered' });
});

test('what the panel composes: the notification settings and Lock Screen triage over one live app', async () => {
  const live: any = { controller: { state: { all: () => [], get: () => undefined } } };
  const ops = phonePush({
    live,
    prefs: () => ({}),
    momoOn: () => false,
    agentOf: () => 'a',
    reachable: () => true,
    cwdOf: async () => null,
  });
  assert.equal(ops.lockScreen, live.lockScreen);
  assert.equal(typeof ops.get, 'function');
  assert.equal(await ops.lockScreen.find('p', 'r', 'v'), null);
});

test('Allow reads the real folder: an ordinary file there is read or edited, a link that leaves it is not', async () => {
  const folder = tempDir();
  writeFileSync(join(folder, 'a.ts'), 'a');
  symlinkSync('/etc/hosts', join(folder, 'b.ts'));
  for (const [approval, outcome] of [
    [codex('cat a.ts', { cwd: folder }), 'allowed'],
    [codex('cat b.ts'), 'app'],
    [{ id: 2, method: 'claude/permission', params: { toolName: 'Edit', input: { file_path: join(folder, 'a.ts') } } }, 'allowed'],
    [{ id: 3, method: 'claude/permission', params: { toolName: 'Edit', input: { file_path: join(folder, 'b.ts') } } }, 'app'],
  ] as [any, string][]) {
    const r = macRig([approval], { folder });
    assert.deepEqual(await r.answer(versionOf(r.live.controller.state, 'chat-1', approval)), { outcome }, JSON.stringify(approval.params));
  }
});

test('an edit and then a test run, each from the Lock Screen, cannot add up to running the agent’s code: the run needs the app', async () => {
  const folder = tempDir();
  writeFileSync(join(folder, 'login.test.ts'), 'x');
  const edit = { id: 'e', method: 'claude/permission', params: { toolName: 'Edit', input: { file_path: join(folder, 'login.test.ts') } } };
  const runs = [
    { id: 'r1', method: 'claude/permission', params: { toolName: 'Bash', input: { command: 'npm test' } } },
    codex(['/bin/zsh', '-lc', 'pytest']),
    {
      id: 'r3',
      method: 'acp/permission',
      params: {
        toolCall: { kind: 'execute', title: 'go test', rawInput: { command: 'go test ./...' } },
        options: [{ optionId: 'a', kind: 'allow_once' }],
      },
    },
  ];
  for (const run of runs) {
    const r = macRig([edit, run], { folder });
    const versionAt = (i: number) => versionOf(r.live.controller.state, 'chat-1', r.state.get('chat-1')!.approvals[i]);
    const asked = versionAt(1);
    assert.deepEqual(await r.answer(versionAt(0)), { outcome: 'allowed' }, 'the edit of an ordinary source');
    assert.deepEqual(await r.answer(asked), { outcome: 'app' }, JSON.stringify(run.params));
    assert.deepEqual(
      r.answers.map((a) => a.approvalId),
      ['e'],
      'nothing but the edit was answered',
    );
  }
});
