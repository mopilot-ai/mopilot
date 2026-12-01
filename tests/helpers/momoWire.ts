// A stand-in machine for the MoMo acceptance steps (scripts/host-accept/milestones/momo.mjs): one or two Hosts behind the line protocol, answering host.momo* by method name, and the shell commands the steps run.
import { mock } from 'node:test';

export type H = Record<string, any>;
export type Over = Record<string, (p: any, h: H, sock: string, w: any) => any>;

const refuse = (message: string, code?: string) => Object.assign(new Error(message), code ? { code } : {});
export const B_SOCK = '/home/u/momo-b/host.sock';

const newHost = (): H => ({
  granted: false,
  home: null,
  briefed: false,
  polls: 0,
  turns: 0,
  decisions: 0,
  moved: false,
  rows: [{ id: 'row-1' }],
  cards: [
    { id: 'c-seed', summary: 'Send the seed message', status: 'pending' },
    { id: 'c-hang', summary: 'Send the hanging message', status: 'pending' },
  ],
});

/** The Host's answers; a fenced (moved) Host refuses what writes. */
const base: Over = {
  'host.momoStatus': (_p, h) => {
    if (!h.granted) throw refuse('Unknown request host.momoStatus');
    return { home: h.home, daily: { n: h.briefed && h.polls++ >= 1 ? 1 : 0 } };
  },
  'host.momoGrant': (_p, h) => ((h.granted = true), { granted: true }),
  'host.momoHomeStart': (p, h) => ((h.home = { homeId: p.homeId, leaseEpoch: 1, state: 'running' }), { home: h.home }),
  'host.momoChat': (_p, h) => {
    if (h.moved) throw refuse('this Host is not home');
    return { chatId: 'chat-1' };
  },
  'chat.subscribe': () => ({}),
  'chat.send': (p, h, _s, w) => {
    if (h.moved) throw refuse('not home', 'not_home');
    for (const item of [
      { t: 'event', event: { kind: 'other' } },
      { t: 'assistant', text: 'hi' },
      { t: 'event', event: { kind: 'turnEnd' } },
    ])
      w.emit(p.chatId, item);
    return { turnId: 't1' };
  },
  'host.momoTurn': (_p, h) => ({ state: h.turns++ ? 'settled' : 'unknown' }),
  'host.momoBriefNow': (_p, h) => (h.moved ? { ok: false, cause: 'moved to another Host' } : ((h.briefed = true), { ok: true })),
  'host.momoCards': (_p, h) => ({ cards: h.cards }),
  'host.momoNotes': () => ({}),
  'host.momoRules': () => ({}),
  'host.momoMemory': () => ({}),
  'host.momoNotice': (p, h) => {
    if (h.moved) throw refuse('not home');
    return p.op === 'decisions' ? { decisions: h.decisions++ ? [{ kind: 'tell_now' }] : [] } : { cards: [] };
  },
  'host.momoPrefs': (_p, h) => {
    if (h.moved) throw refuse('not home');
    return {};
  },
  'host.momoTasks': () => ({ code: 'refused', message: "Basic agents can't be limited to asking first. Pick Claude Code or Codex." }),
  'host.momoRows': (_p, h) => ({ rows: h.rows }),
  'host.momoLaneIntent': (p, h) => {
    if (h.moved) return 'not-home';
    const card = h.cards.find((c: any) => c.id === p.intent.id);
    if (card) card.status = /hanging/.test(card.summary) ? 'consumed' : 'allowed';
    return { ok: true };
  },
  'host.momoMove': (p, h) => {
    const set = (state: string, leaseEpoch = 1) => (h.home = { ...h.home, state, leaseEpoch });
    if (p.op === 'offer') return { targetKey: 'k', signKey: 's' };
    if (p.op === 'begin') return set('moving'), { home: h.home };
    if (p.op === 'seal') return { sealed: 'x', bundleHash: 'h' };
    if (p.op === 'commit')
      return (h.home = { homeId: p.homeId, leaseEpoch: p.leaseEpoch, state: 'running' }), { receipt: 'r', homeId: p.homeId };
    if (p.op === 'finish') return (h.moved = true), (h.home = { ...h.home, state: 'moved', movedTo: { name: p.name } }), {};
    if (p.op === 'cancel') return set('running'), {};
    if (p.op === 'reclaim') return set('running', 2), {};
    return {};
  },
};

/** Machine, shell and the connections of the line protocol. @param over answers that replace the stand-in's, by method @param shell answers the shell command first (undefined: the stand-in's) */
export function momoWorld(over: Over = {}, shell: (cmd: string, w: any) => string | undefined = () => undefined) {
  const w: any = {
    hosts: { '/s': newHost(), [B_SOCK]: newHost() } as Record<string, H>,
    cmds: [] as string[],
    inputs: [] as any[],
    pids: ['1'] as string[],
    conns: [] as { sock: string; push: (s: string) => void }[],
    emit(chatId: string, item: object) {
      for (const c of w.conns) setImmediate(() => c.push(`${JSON.stringify({ event: 'frame', chatId, frame: { item } })}\n`));
    },
  };
  const out = (stdout: string) => ({ code: 0, stdout, stderr: '' });
  w.m = {
    async run(cmd: string, input?: any) {
      w.cmds.push(cmd);
      if (input !== undefined) w.inputs.push(input);
      const said = shell(cmd, w);
      if (said !== undefined) return out(said);
      if (cmd.startsWith('date')) return out('2026-11-23 10:00:00\n');
      if (cmd.includes('versions/*')) return out('/v/1\n');
      if (cmd.includes('bin/node')) return out('/n/bin/node\n');
      if (cmd.includes('show -p MainPID')) return out(w.pids.length > 1 ? w.pids.shift()! : w.pids[0]);
      if (cmd.includes('kill -s KILL'))
        return (w.pids = ['1', '', '0', '2']), (w.hosts['/s'].rows = [{ id: 'cutshort:1', text: 'cut short: uncertain' }]), out('');
      if (cmd.includes('grep -o "Pairing')) return out('Pairing code: AAAA-BBBB-CCCC\n');
      if (cmd.includes('grep -c')) return out('0\n');
      if (cmd.startsWith('echo ')) return out('/home/u/momo-b\n');
      return out('');
    },
    open(cmd: string) {
      const sock = /nc -U '([^']*)'/.exec(cmd)?.[1] ?? '/s';
      let push = (_: string) => undefined;
      w.conns.push({ sock, push: (s: string) => push(s) });
      return {
        write(line: string) {
          const { id, method, params } = JSON.parse(line);
          const host = w.hosts[sock];
          const handler = over[method] ?? base[method];
          setImmediate(async () => {
            try {
              const result = method === 'host.hello' ? { agreed: true } : handler ? await handler(params, host, sock, w) : {};
              push(`${JSON.stringify({ id, result })}\n`);
            } catch (e: any) {
              push(`${JSON.stringify({ id, error: e.message, code: e.code })}\n`);
            }
          });
        },
        onData: (fn: (s: string) => void) => void (push = fn as any),
        kill: () => undefined,
        closed: new Promise(() => undefined),
      };
    },
  };
  return w;
}

export const ctxFor = (w: any, state: Record<string, any> = {}, deps: Record<string, any> = {}) => ({
  m: w.m,
  deps: {
    authenticate: async () => undefined,
    helloParams: () => ({}),
    pairWith: async (request: any) => (await request('status', {}), { hostId: 'host-b' }),
    ...deps,
  },
  state: { socket: '/s', identity: {}, dataDir: '/d', testEntry: { V: '/v/1', seedDir: '/d/momo-seed' }, ...state },
  nonce: 'n',
});

/** The waits between polls shortened (the steps wait 300 to 1000 ms between tries); a request's 60 s timeout is unref'd, since a request whose send threw (the tap) never clears it. */
export function quickWaits() {
  const real = globalThis.setTimeout;
  mock.method(globalThis, 'setTimeout', ((fn: any, ms?: number, ...a: any[]) => {
    const timer: any = real(fn, ms !== undefined && ms >= 300 && ms <= 1000 ? 1 : ms, ...a);
    if (ms !== undefined && ms >= 60_000) timer.unref();
    return timer;
  }) as any);
}
