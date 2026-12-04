// What the running limit's tests share (tests/orchestrationRunningCap*.test.ts): an orchestration on a fake clock whose sent linked sessions stay running until a test ends their turn.
import { createRequire } from 'node:module';
import { orchestration, SESSION_BACKGROUND as BACKGROUND } from './orchestration-harness.ts';
import { useFakeClock as fakeClockFor } from './ports/clock.ts';
import { tick } from './async-scenarios.ts';

const require = createRequire(import.meta.url);
const { orchestrationView } = require('../../electron/app/orchestration.cjs');

/** An orchestration whose sent chats stay running until the test ends their turn. */
export function cappedOrchestration(t: any, limit: number | null = 2, over: any = {}) {
  const clock = fakeClockFor(t, 1000);
  const state = { limit, usage: null as any };
  const h = orchestration({
    now: () => clock.now(),
    send: async (id: string, item: any) => {
      h.log.push(['send', id, item]);
      h.states.set(id, { turn: 'running', activeTurn: { id: `pending-${item.id}`, human: false } });
      return { started: true };
    },
    controllerSend: (id: string, item: any) => {
      h.log.push(['send', id, item]);
      h.states.set(id, { turn: 'running', activeTurn: { id: `pending-${item.id}`, human: false } });
      return { action: 'started' };
    },
    ...over,
    deps: { runningCap: () => state.limit, headroomHold: () => !!state.usage, quota: () => state.usage, ...over.deps },
  });
  h.userTurn();
  const start = (title: string, extra: object = {}) => {
    clock.advance(1);
    return h.orch.start('top', { background: BACKGROUND, title, prompt: `do ${title}`, ...extra });
  };
  const sentTo = (id: string) => h.log.filter((l: any) => l[0] === 'send' && l[1] === id);
  const idle = (id: string) => h.states.set(id, { turn: 'idle' });
  /** `id`'s turn ends cleanly */
  const finish = async (id: string) => {
    idle(id);
    h.orch.finished({ chatId: id, inputToken: null, text: 'done', completed: true });
    h.flush();
    await tick();
  };
  const view = () => orchestrationView(h.journal.data);
  return { ...h, clock, state, start, sentTo, idle, finish, view };
}
