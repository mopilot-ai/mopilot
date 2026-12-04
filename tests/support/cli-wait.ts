// A controller as `mopilot chat send --wait` sees it, and the steps its tests script (tests/cliSendWait*.test.ts).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { sendAndWait, turnWatch } = require('../../electron/cli/wait.cjs');
const { cliMessageId } = require('../../electron/remote/messageIdentity.cjs');

/** A controller as the wait sees it: state, the running turn's token, and its finish hook. */
export function controller(over: any = {}) {
  const state: any = { turn: 'idle', queue: [], crashed: null };
  const rt: any = { inputToken: null };
  const finished: unknown[] = [];
  const c: any = {
    state: { get: () => state },
    rt: () => rt,
    chatOf: () => 'c1',
    isCurrentSource: () => true,
    onFinished: (e: unknown) => void finished.push(e),
    ...over,
  };
  return { c, state, rt, finished };
}

export const ITEM = cliMessageId('c1', 'send-1');
export const MINE = `pending-${ITEM}`;

/** Runs a wait; `script[n]` happens during the n-th sleep. */
export function waiting(h: ReturnType<typeof controller>, script: (() => void)[], onSend: () => void = () => {}) {
  let now = 0;
  const sends: any[] = [];
  const sleeps: number[] = [];
  const result = sendAndWait({
    turns: turnWatch(h.c),
    send: async (p: unknown) => (sends.push(p), onSend(), { sent: true }),
    params: { chatId: 'c1', text: 'go' },
    now: () => now,
    uuid: () => 'send-1',
    sleep: async (ms: number) => {
      sleeps.push(ms);
      now += ms;
      script.shift()?.();
      assert.ok(sleeps.length < 1000, 'the wait never ends');
    },
  });
  return { result, sends, sleeps };
}
export const run =
  (h: ReturnType<typeof controller>, token = MINE) =>
  () => {
    h.state.turn = 'running';
    h.state.queue = [];
    h.rt.inputToken = token;
  };
export const end =
  (h: ReturnType<typeof controller>, completed: boolean, token = MINE, chatId = 'c1', text: string | null = 'Done.') =>
  () => {
    h.state.turn = 'idle';
    h.rt.inputToken = null;
    h.c.onFinished({ chatId, inputToken: token, completed, text });
  };
export const code = (c: string) => (e: any) => e.code === c;
