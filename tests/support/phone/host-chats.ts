// A Host's side of a machine chat for tests of the phone's follow (shared/remote/phoneChats.mjs): its items, frames, and a session that answers a subscribe with them.
import { createPhoneChats } from '../../../shared/remote/phoneChats.mjs';

export const ev = (turnId: string, event: object) => ({ t: 'event', family: 'acp', event: { turnId, ...event } });
export const start = (t: string, text: string) =>
  ev(t, { kind: 'turnStart', user: { id: `u-${t}`, clientId: t, content: [{ type: 'text', text }] } });
export const said = (t: string, text: string) =>
  ev(t, { kind: 'update', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } });
export const step = (t: string, id: string, status = 'completed') =>
  ev(t, { kind: 'update', update: { sessionUpdate: 'tool_call', toolCallId: id, title: `run ${id}`, kind: 'execute', status } });
export const done = (t: string) => ev(t, { kind: 'turnEnd', stopReason: 'end_turn' });
export const hello = (o: any = {}) => ({
  t: 'hello',
  seq: 0,
  rev: 3,
  epoch: 4,
  generation: 'g1',
  snapshot: { rev: 3, items: [start('t1', 'hi'), said('t1', 'hello'), done('t1')] },
  inFlightEphemeral: [],
  ...o,
});
export const durable = (rev: number, item: object, extra: object = {}) => ({ t: 'durable', seq: rev, rev, item, ...extra });
/** Words the Host is still writing. */
export const words = (key: string, text: string, turnId = 't2', extra: object = {}) => ({
  t: 'delta',
  seq: 5,
  key,
  delta: { turnId, sessionUpdate: 'agent_message_chunk', text, ...extra },
});
export const frame = (chatId: string, f: object) => ({ event: 'frame', chatId, frame: f });

export function rig(
  o: {
    /** What a subscribe is answered with: the frames, or a function of its parameters that gives them (or throws). */
    frames?: any[] | ((p: any) => any[] | Promise<any[]>);
    subscribe?: (p: any) => void;
    history?: (p: any) => any;
    send?: (p: any) => any;
    stop?: (p: any) => any;
    start?: (p: any) => any;
  } = {},
) {
  const emitted: any[] = [];
  const calls: any[] = [];
  const moved: string[] = [];
  const held: string[] = [];
  const session: any = {
    async subscribe(p: any) {
      calls.push(['subscribe', p]);
      o.subscribe?.(p);
      const frames = typeof o.frames === 'function' ? await o.frames(p) : (o.frames ?? [hello()]);
      for (const f of frames) chats.onEvent('m1', { event: 'frame', chatId: p.chatId, frame: f });
      return { subscribed: true };
    },
    async history(p: any) {
      calls.push(['history', p]);
      return o.history?.(p);
    },
    async send(p: any) {
      calls.push(['send', p]);
      return o.send ? o.send(p) : { turnId: 'tx' };
    },
    async stop(p: any) {
      calls.push(['stop', p]);
      return o.stop ? o.stop(p) : { stopped: true };
    },
    async start(p: any) {
      calls.push(['start', p]);
      return o.start ? o.start(p) : { chatId: p.chatId };
    },
  };
  const chats = createPhoneChats({
    host: async () => session,
    hostKeyOf: (m: string) => (m === 'm1' ? 'a'.repeat(64) : null),
    emit: (chatId: string, event: any) => emitted.push({ chatId, ...event }),
    cardsMoved: (machineId: string) => moved.push(machineId),
    held: (machineId: string) => held.push(machineId),
    now: () => 1000,
  });
  return {
    chats,
    emitted,
    calls,
    session,
    moved,
    held,
    /** The parameters of every subscribe so far. */
    asked: () => calls.filter((c) => c[0] === 'subscribe').map((c) => c[1]),
    /** A frame of a chat arrives. */
    push: (f: object, chatId = 'c1') => chats.onEvent('m1', frame(chatId, f)),
  };
}
