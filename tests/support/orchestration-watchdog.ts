// What the watchdog's tests share (tests/orchestrationWatchdog*.test.ts): an orchestration with the watchdog attached on a fake clock, linked sessions that stay running, and each harness's tool events.
import { createRequire } from 'node:module';
import { orchestration, SESSION_BACKGROUND as BACKGROUND } from './orchestration-harness.ts';
import { useFakeClock as fakeClockFor } from './ports/clock.ts';

const require = createRequire(import.meta.url);
const { attachWatchdog, TICK_MS } = require('../../electron/session/orchestration/watchdog.cjs');

export async function watched(t: any, over: any = {}) {
  const clock = fakeClockFor(t, 1000);
  const flags = { on: true };
  const h = orchestration({
    now: () => clock.now(),
    send: async (id: string, item: any) => {
      h.log.push(['send', id, item]);
      h.states.set(id, { turn: 'running', activeTurn: { id: `pending-${item.id}`, human: false } });
      return { started: true };
    },
    ...over,
    deps: { watchdog: () => flags.on, ...over.deps },
  });
  const stale = new Set<string>();
  const controller: any = h.controller;
  Object.assign(controller, {
    chatOf: (key: string) => key,
    requestChat: (thread: string) => thread.split('/')[0],
    requestThread: (thread: string) => thread.split('/')[0],
    isCurrentSource: (_chat: string, source: { key: string }) => !stale.has(source.key),
  });
  const chatDeletion: any = {};
  const dog = attachWatchdog({ orchestrator: h.orch, controller, chatDeletion });
  h.userTurn();
  const start = async (title: string) => (await h.orch.start('top', { background: BACKGROUND, title, prompt: `do ${title}` })).chat_id;
  const id: string = await start('Audit');
  // as the controller does before a brief goes: the watchdog sees the turn start
  await controller.beforeDispatch({ chatId: id, kind: 'turn', item: {} });
  const idleParent = () => h.states.set('top', { turn: 'idle' });
  idleParent();
  /** pass `ms` of awake time, a look at a time */
  const pass = (ms: number) => {
    for (let left = ms; left > 0; left -= TICK_MS) {
      clock.advance(Math.min(left, TICK_MS));
      h.flush();
    }
  };
  const wakes = () => h.log.filter((l: any) => l[0] === 'send' && l[1] === 'top').map((l: any) => l[2].text);
  const stall = (chat = id) => h.journal.child(chat)?.stall;
  const live = (family: string, e: any) => {
    controller.onLiveEvent(family, e);
    h.flush();
  };
  let calls = 0;
  /** one Codex command from start to end */
  const command = (output = 'same', status = 'completed', chat = id) => {
    const item = { type: 'commandExecution', id: `cmd${++calls}`, command: 'npm test', cwd: '/repo', durationMs: calls };
    live('codex', { method: 'item/started', params: { threadId: chat, item } });
    live('codex', { method: 'item/completed', params: { threadId: chat, item: { ...item, status, aggregatedOutput: output } } });
  };
  /** the same command `times` over, three minutes apart: six of them span a quarter of an hour */
  const repeat = (output = 'same', times = 6, status = 'completed') => {
    for (let i = 0; i < times; i++) {
      if (i) pass(3 * TICK_MS);
      command(output, status);
    }
  };
  const hook = (name: string, arg: any) => {
    controller[name](arg);
    h.flush();
  };
  return {
    ...h,
    clock,
    flags,
    dog,
    controller,
    chatDeletion,
    stale,
    id,
    start,
    idleParent,
    pass,
    wakes,
    stall,
    live,
    command,
    repeat,
    hook,
  };
}
