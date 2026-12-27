// `mopilot chat send --wait` (electron/cli/wait.cjs): the same send, then the controller's own end of the turn the message starts; only a completed turn answers, with the reply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
// @ts-ignore: plain ESM without declarations
import { humanText, parseArgs } from '../host/src/appCli.mjs';
import { controller, ITEM, MINE, waiting, run, end, code } from './support/cli-wait.ts';

const require = createRequire(import.meta.url);
const { sendAndWait, turnWatch, POLL_MS, START_MS } = require('../electron/cli/wait.cjs');
const { plan } = require('../electron/cli/policy.cjs');
const { CLI_METHODS } = require('../electron/remote/cliMethods.cjs');
const { ownedMessageParams, cliMessageId } = require('../electron/remote/messageIdentity.cjs');
const { CommandLineServer, CLI_CLIENT } = require('../electron/cli/server.cjs');

test('--wait is part of chat send only, and permits the command line nothing new', () => {
  assert.equal((parseArgs(['chat', 'send', 'c1', '--wait', 'go']) as any).args.wait, true);
  assert.deepEqual(plan('chat.send', { chat: 'c1', text: 'go', wait: true }), {
    via: 'remote',
    command: 'chat.send',
    method: 'chat.send',
    params: { chatId: 'c1', text: 'go' },
    wait: true,
  });
  assert.equal('wait' in plan('chat.send', { chat: 'c1', text: 'go', wait: false }), false);
  assert.throws(() => plan('chat.send', { chat: 'c1', text: 'go', wait: 'yes' }), /takes no value/);
  assert.throws(() => plan('chat.stop', { chat: 'c1', wait: true }), /takes no --wait/);
  assert.throws(() => plan('chat.send', { chat: 'c1', text: 'go', sendId: 's' }), /takes no --sendId/);
  assert.equal(CLI_METHODS.has('chat.read'), false);
  assert.equal(humanText('chat.send', { sent: true, reply: 'Done.' }), 'Done.');
  assert.match(humanText('chat.send', { sent: true }), /"sent": true/);
});

test('main derives the message’s native id for the command line’s send id, and for no other command', () => {
  const sent = ownedMessageParams(CLI_CLIENT, 'chat.send', { chatId: 'c1', sendId: 's1' });
  assert.equal(sent.nativeMessageId, cliMessageId('c1', 's1'));
  assert.notEqual(cliMessageId('c1', 's1'), cliMessageId('c2', 's1'));
  const plain = { chatId: 'c1' };
  assert.equal(ownedMessageParams(CLI_CLIENT, 'chat.send', plain), plain);
  const start = { startId: 's1' };
  assert.equal(ownedMessageParams(CLI_CLIENT, 'chat.start', start), start);
});

test('a completed turn of this message answers with its reply, after the turns queued ahead of it', async () => {
  const h = controller();
  h.state.turn = 'running';
  h.rt.inputToken = 'pending-earlier';
  h.state.queue = [{ id: ITEM }];
  const w = waiting(h, [end(h, true, 'pending-earlier', 'c1', 'not yours'), end(h, true, MINE, 'other'), run(h), end(h, true)]);
  assert.deepEqual(await w.result, { sent: true, reply: 'Done.' });
  assert.deepEqual(w.sends, [{ chatId: 'c1', text: 'go', sendId: 'send-1' }]);
  assert.deepEqual(w.sleeps, [POLL_MS, POLL_MS, POLL_MS, POLL_MS]);
  assert.equal(h.finished.length, 3, 'the hook that was there still hears every end');
});

test('a turn that ends before the send answers is still heard; one with no words answers an empty reply', async () => {
  const h = controller();
  const w = waiting(h, [], () => end(h, true, MINE, 'c1', null)());
  assert.deepEqual(await w.result, { sent: true, reply: '' });
});

test('a failed, stopped or cut-off turn is an error, never its partial reply', async () => {
  const h = controller();
  await assert.rejects(waiting(h, [run(h), end(h, false)]).result, code('turn_not_finished'));
});

test('a chat that stops on an error is an error, with its words when it has them', async () => {
  for (const reason of ['The harness exited', null]) {
    const h = controller();
    const crash = () => {
      Object.assign(h.state, { turn: 'crashed', crashed: reason });
      h.rt.inputToken = null;
    };
    await assert.rejects(
      waiting(h, [run(h), crash]).result,
      (e: any) => e.code === 'turn_failed' && e.message.includes(reason ?? 'on an error.'),
    );
  }
});

test('a message steered into a running turn does not take that turn’s reply as its own', async () => {
  const h = controller();
  run(h, 'pending-earlier')();
  await assert.rejects(waiting(h, []).result, code('joined_turn'));
  // a moment between leaving the queue and its own turn starting is not that
  const hand = controller();
  run(hand, 'pending-earlier')();
  assert.deepEqual(await waiting(hand, [run(hand), end(hand, true)]).result, { sent: true, reply: 'Done.' });
});

test('an idle chat that never takes the message, or loses its turn without an end, is an error after a minute', async () => {
  // taken off the queue (held elsewhere), it may still go: said so
  const held = controller();
  const w = waiting(held, []);
  await assert.rejects(
    w.result,
    (e: any) => e.code === 'not_started' && /check the chat in MoPilot before sending it again/.test(e.message),
  );
  assert.equal(w.sleeps.length, START_MS / POLL_MS);
  const lost = controller();
  await assert.rejects(waiting(lost, [run(lost), () => Object.assign(lost.state, { turn: 'idle' })]).result, code('turn_not_finished'));
});

test('a chat on another machine is refused before anything is sent', async () => {
  const h = controller({ remote: { owns: () => true } });
  const w = waiting(h, []);
  await assert.rejects(w.result, code('wait_unsupported'));
  assert.deepEqual(w.sends, []);
});

test('a refused send and a command line that goes away end the wait', async () => {
  const h = controller();
  const turns = turnWatch(h.c);
  assert.equal(turnWatch(h.c), turns, 'one hook per controller');
  const refused = sendAndWait({ turns, send: () => Promise.reject(new Error('That chat is gone.')), params: { chatId: 'c1' } });
  await assert.rejects(refused, /gone/);
  run(h)();
  const stop = new AbortController();
  const left = sendAndWait({ turns, send: async () => ({}), params: { chatId: 'c1' }, signal: stop.signal });
  setImmediate(() => stop.abort());
  await assert.rejects(left, /abort/i);
});

test('the endpoint runs --wait through the remote service and the controller’s turns', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wait-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const h = controller();
  const calls: any[] = [];
  const remote = {
    call: async (client: any, method: string, params: any) => {
      calls.push([client.kind, method]);
      const id = `pending-${cliMessageId('c1', params.sendId)}`;
      setImmediate(end(h, true, id));
      return { sent: true };
    },
  };
  const make = (turns?: () => unknown) =>
    new CommandLineServer({ dir, remote: () => remote, registry: () => null, records: () => null, approve: async () => true, turns });
  const server = make(() => turnWatch(h.c));
  assert.deepEqual(await server.run('chat.send', { chat: 'c1', text: 'go', wait: true }), { sent: true, reply: 'Done.' });
  assert.deepEqual(calls, [['cli', 'chat.send']]);
  for (const early of [make(), make(() => null)])
    await assert.rejects(early.run('chat.send', { chat: 'c1', text: 'go', wait: true }), code('starting'));
});

test('the app hands the endpoint its controller’s turns once there is a controller', async () => {
  const { openCommandLine } = require('../electron/app/commandLine.cjs');
  const options: any[] = [];
  const live: any = {};
  // the endpoint exists only for someone who installed the command: main's sealed choice
  const keychain: any = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'keychain',
    encryptString: (t: string) => Buffer.from(t),
    decryptString: (b: Buffer) => b.toString(),
  };
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wait-'));
  require('../electron/cli/choice.cjs').cliChoice({ userData, safeStorage: keychain }).set();
  const line = openCommandLine({
    safeStorage: keychain,
    sweep: async () => [],
    app: { getPath: () => userData, getVersion: () => '1', on: () => {}, commandLine: { getSwitchValue: () => '' } },
    live,
    isFlagEnabled: () => true,
    makeServer: (o: unknown) => (options.push(o), { listen: async () => {}, close: () => {} }),
    dialog: {},
    approve: async () => true,
  });
  await line.sync();
  assert.equal(options[0].turns(), undefined, 'not before the controller is up');
  const h = controller();
  live.controller = h.c;
  assert.equal(options[0].turns(), turnWatch(h.c));
});

test('a reply cut off at a length or usage limit is an error', async () => {
  const h = controller();
  const cut = () => {
    h.rt.token = 't1';
    h.c.onLiveEvent('acp', { kind: 'turnEnd', key: 'k', turnId: 't1', stopReason: 'max_tokens' });
    end(h, true)();
  };
  await assert.rejects(waiting(h, [run(h), cut]).result, code('turn_cut_off'));
  const limited = controller();
  const quota = () => {
    limited.c.onLimit('c1');
    end(limited, true)();
  };
  await assert.rejects(
    waiting(limited, [run(limited), quota]).result,
    (e: any) => e.code === 'turn_cut_off' && /usage limit/.test(e.message),
  );
});

test('a mark of another turn or segment, or of a turn that crashed, is not this reply’s', async () => {
  let current = true;
  const h = controller({ isCurrentSource: () => current });
  turnWatch(h.c);
  // a limit marked while idle, or on a turn that then crashed without an end
  h.c.onLimit('c1');
  const stale = () => {
    h.rt.token = 'now';
    h.c.onLiveEvent('acp', { kind: 'turnEnd', key: 'k', turnId: 'earlier', stopReason: 'max_tokens' });
    current = false;
    h.c.onLiveEvent('acp', { kind: 'turnEnd', key: 'old', stopReason: 'max_tokens' });
    current = true;
    h.c.onLiveEvent('acp', { kind: 'turnEnd', key: 'k', stopReason: 'end_turn' });
    h.c.onLiveEvent('claude', { kind: 'turnEnd', stopReason: 'max_tokens' });
    h.c.onLiveEvent('acp', { kind: 'update' });
    end(h, true)();
  };
  assert.deepEqual(await waiting(h, [run(h), stale]).result, { sent: true, reply: 'Done.' });
});

test('a turn that did not start while the message stays queued says not to send it again', async () => {
  for (const [warning, queued] of [
    ['Your message is queued. The switch could not settle.', true],
    [null, true],
    // held by a window for Codex's writer lock: not in the queue here
    ['Your message is waiting to be sent.', false],
  ] as const) {
    const h = controller();
    const failed = () => {
      run(h)();
      end(h, false)();
      h.state.queue = queued ? [{ id: ITEM }] : [];
    };
    const steps = [failed];
    const wait = sendAndWait({
      turns: turnWatch(h.c),
      send: async () => ({ sent: true, ...(warning ? { warning } : {}) }),
      params: { chatId: 'c1', text: 'go' },
      uuid: () => 'send-1',
      sleep: async () => void steps.shift()?.(),
    });
    await assert.rejects(wait, (e: any) => e.code === 'still_queued' && e.message.includes(warning ?? 'send it again.'));
  }
});

test('what a crashed turn had said is never the next turn’s reply', async () => {
  const { setup } = await import('./support/controller-coverage/setup.ts');
  const { c, state } = setup();
  state.patch('cx1', { turn: 'running' });
  c.rt('cx1').lastText = 'Deleting the files…';
  assert.equal(c.crash('cx1', 'gone'), true);
  assert.equal(c.rt('cx1').lastText, null);
});

test('a discarded message is not said to be kept', async () => {
  const h = controller();
  const steps = [() => (run(h)(), end(h, false)())];
  const wait = sendAndWait({
    turns: turnWatch(h.c),
    send: async () => ({ sent: true, warning: 'The message was discarded before it reached the harness.' }),
    params: { chatId: 'c1', text: 'go' },
    uuid: () => 'send-1',
    sleep: async () => void steps.shift()?.(),
  });
  await assert.rejects(wait, code('turn_not_finished'));
});

test('another message steered into the turn leaves no reply to hand out; one the harness refused changes nothing', async () => {
  const steer = (h: ReturnType<typeof controller>, id: string, started: boolean | null) => () => {
    const delivery = { chatId: 'c1', kind: 'steer', item: { id } };
    h.c.beforeDispatch(delivery);
    if (started !== null) h.c.onDispatchResult({ ...delivery, result: { started } });
  };
  for (const [completed, answered] of [
    [true, true],
    [true, null],
    [false, true],
  ] as const) {
    const h = controller();
    await assert.rejects(waiting(h, [run(h), steer(h, 'b', answered), steer(h, 'c', null), end(h, completed)]).result, code('turn_shared'));
  }
  const refused = controller();
  const w = waiting(refused, [run(refused), steer(refused, 'b', false), end(refused, true)]);
  assert.deepEqual(await w.result, { sent: true, reply: 'Done.' });
  // a steer into an earlier turn is not this one's, and a turn's own start is no steer
  const earlier = controller();
  turnWatch(earlier.c);
  run(earlier, 'pending-earlier')();
  steer(earlier, 'b', true)();
  const start = () => {
    earlier.c.beforeDispatch({ chatId: 'c1', kind: 'turn', item: { id: 'a' } });
    earlier.c.onDispatchResult({ chatId: 'c1', kind: 'turn', item: { id: 'a' }, result: { started: false } });
    earlier.c.onDispatchResult({ chatId: 'nobody', kind: 'steer', item: { id: 'z' }, result: { started: false } });
  };
  assert.deepEqual(await waiting(earlier, [run(earlier), start, end(earlier, true)]).result, { sent: true, reply: 'Done.' });
});

test('a message still waiting in the queue is said to be queued, whatever else stops the wait', async () => {
  const crashed = controller();
  crashed.state.queue = [{ id: ITEM }];
  const crash = () => Object.assign(crashed.state, { turn: 'crashed', crashed: 'The harness exited' });
  await assert.rejects(waiting(crashed, [crash]).result, code('still_queued'));
  const held = controller();
  held.state.queue = [{ id: ITEM }];
  let at = 0;
  const wait = sendAndWait({
    turns: turnWatch(held.c),
    send: async () => ({ sent: true }),
    params: { chatId: 'c1', text: 'go' },
    uuid: () => 'send-1',
    now: () => (at += START_MS),
    sleep: async () => {},
  });
  await assert.rejects(wait, (e: any) => e.code === 'still_queued' && /don't send it again/.test(e.message));
});

test('a turn that ends with a card still open is not a success; a settled question is no card', async () => {
  for (const open of [{ approvals: [{ id: 1 }] }, { questions: [{ status: 'pending' }] }]) {
    const h = controller();
    const ask = () => {
      Object.assign(h.state, open);
      end(h, true)();
    };
    await assert.rejects(waiting(h, [run(h), ask]).result, code('awaiting_approval'));
  }
  const settled = controller();
  Object.assign(settled.state, { approvals: [], questions: [{ status: 'answered' }] });
  assert.deepEqual(await waiting(settled, [run(settled), end(settled, true)]).result, { sent: true, reply: 'Done.' });
});

test('a message steered into a turn that ends at once is said to have joined it; one refused just after goes on', async () => {
  const steer = (h: ReturnType<typeof controller>, started: boolean | null) => {
    const delivery = { chatId: 'c1', kind: 'steer', item: { id: ITEM } };
    h.c.beforeDispatch(delivery);
    if (started !== null) h.c.onDispatchResult({ ...delivery, result: { started } });
  };
  const joined = controller();
  turnWatch(joined.c);
  run(joined, 'pending-earlier')();
  // the whole turn it joined is over before the wait looks again
  const whole = () => {
    steer(joined, true);
    end(joined, true, 'pending-earlier')();
    Object.assign(joined.state, { turn: 'idle' });
  };
  const w = waiting(joined, [], whole);
  await assert.rejects(w.result, code('joined_turn'));
  assert.equal(w.sleeps.length, 1);
  for (const after of ['queued', 'running'] as const) {
    const h = controller();
    turnWatch(h.c);
    run(h, 'pending-earlier')();
    const pending = () => {
      steer(h, null);
      end(h, true, 'pending-earlier')();
      Object.assign(h.state, { turn: 'idle' });
    };
    const refused = () => {
      if (after === 'queued') h.state.queue = [{ id: ITEM }];
      else run(h)();
    };
    const own = () => {
      h.state.queue = [];
      run(h)();
    };
    assert.deepEqual(await waiting(h, [refused, own, end(h, true)], pending).result, { sent: true, reply: 'Done.' });
  }
});
