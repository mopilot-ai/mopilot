// Fake clocks for the phone link tests: a reducer driver that delivers its wake effects, and a task loop with a model relay for the shell.
import {
  initialLinkModel,
  reduce,
  snapshotOf,
  type LinkEffect,
  type LinkEvent,
  type LinkHello,
  type NetType,
} from '../../mobile/src/linkReducer.ts';
import type { LinkDeps, LinkHooks, LinkTransport } from '../../mobile/src/link.ts';

export const HELLO: LinkHello = { acks: true, tokenExpiresAt: null, info: null };

/** The reducer alone: the test is the transport and sends the answers itself. */
export function sim(net: NetType = 'wifi', seed = 7) {
  let now = 0;
  let model = initialLinkModel(0, net, seed);
  let wakeAt: number | null = null;
  const log: Array<{ at: number; effect: LinkEffect }> = [];
  const api = {
    get now() {
      return now;
    },
    get snap() {
      return snapshotOf(model);
    },
    log,
    /** Answers every ping at once while on. */
    autoPong: false,
    send(e: LinkEvent): LinkEffect[] {
      const r = reduce(model, e, now);
      model = r.model;
      const out = [...r.effects];
      for (const effect of r.effects) {
        if (effect.type === 'wake') wakeAt = effect.at;
        log.push({ at: now, effect });
      }
      for (const effect of r.effects)
        if (effect.type === 'ping' && api.autoPong) out.push(...api.send({ type: 'pong', epoch: effect.epoch }));
      return out;
    },
    /** The page is busy: the clock moves and no timer runs. */
    jump(ms: number) {
      now += ms;
    },
    /** One timer firing now, if one is armed. */
    fire() {
      if (wakeAt === null) return [];
      wakeAt = null;
      return api.send({ type: 'wake' });
    },
    /** Time passes with every ping answered: the link stays healthy and counts as stable. */
    settle(ms: number) {
      api.autoPong = true;
      api.tick(ms);
      api.autoPong = false;
    },
    /** Moves the clock, firing the wake effect whenever it falls due; returns every effect on the way. */
    tick(ms: number) {
      const target = now + ms;
      const out: LinkEffect[] = [];
      while (wakeAt !== null && wakeAt <= target) {
        now = Math.max(now, wakeAt);
        wakeAt = null;
        out.push(...api.send({ type: 'wake' }));
      }
      now = target;
      return out;
    },
    of<T extends LinkEffect['type']>(type: T) {
      return log.filter((l) => l.effect.type === type).map((l) => l as { at: number; effect: Extract<LinkEffect, { type: T }> });
    },
    lastDial() {
      return api.of('dial').at(-1)?.effect.epoch ?? 0;
    },
    /** Wants the link, lets a dial of `dialMs` finish and answers it. */
    bringUp(dialMs = 600, hello: LinkHello = HELLO) {
      api.send({ type: 'want', reason: 'selected', on: true });
      api.tick(dialMs);
      api.send({ type: 'opened', epoch: api.lastDial(), hello });
      return api.lastDial();
    },
  };
  return api;
}

type Task = { at: number; seq: number; kind: 'timer' | 'io'; fn: () => void; dead: boolean };
export interface RigSocket {
  id: number;
  epoch: number;
  open: boolean;
  hooks: LinkHooks;
}
export interface RigOptions {
  net?: NetType;
  seed?: number;
  dialMs?: number;
  rttMs?: number;
}

/** Tasks run as an event loop does: one batch per instant, timers first and then delivered messages; what a batch schedules for now waits for the next one. */
export function rig(o: RigOptions = {}) {
  let now = 0;
  let seq = 0;
  let tasks: Task[] = [];
  let random = (o.seed ?? 1) >>> 0;
  const r = {
    dialMs: o.dialMs ?? 600,
    rttMs: o.rttMs ?? 40,
    net: (o.net ?? 'wifi') as NetType,
    /** Dials never answer (a black hole), pings never answer (half open), the relay refuses with a failure. */
    blackhole: false,
    /** A dial answers even after the link cancelled it, as a real socket stack can. */
    answerAfterAbort: false,
    halfOpen: false,
    dialFailure: null as null | { refusal?: 'capacity' | 'account_limit' | 'disabled'; closeCode?: number; halt?: 'notJoined' },
    /** How long a ping answer takes to arrive. */
    pingDelay: () => r.rttMs,
    /** How long a token lives from the moment a socket opens or a renewal answers; null means the hello carries none. */
    tokenTtl: null as number | null,
    /** Renewals answer at once instead of waiting for the test. */
    autoRenew: false,
    onDial: (_epoch: number) => {},
    sockets: [] as RigSocket[],
    dials: [] as number[],
    pings: 0,
    renewals: [] as Array<(v: { expiresAt: number } | Error) => void>,
    throwOn: new Set<string>(),
    /** A socket reports its own close at once, from inside close(). */
    closeEchoes: false,
    get now() {
      return now;
    },
    rand() {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      return random / 4294967296;
    },
    schedule(kind: Task['kind'], ms: number, fn: () => void) {
      const t: Task = { at: now + ms, seq: seq++, kind, fn, dead: false };
      tasks.push(t);
      return () => {
        t.dead = true;
      };
    },
    live: () => r.sockets.filter((s) => s.open),
    timers: () => tasks.filter((t) => !t.dead && t.kind === 'timer').length,
    /** The page is busy: the clock moves on and no task runs until the next advance. */
    jump(ms: number) {
      now += ms;
    },
    async flush() {
      for (let i = 0; i < 12; i++) await Promise.resolve();
    },
    async advance(ms: number) {
      const target = now + ms;
      for (;;) {
        tasks = tasks.filter((t) => !t.dead);
        const first = Math.min(...tasks.map((t) => t.at));
        if (!tasks.length || first > target) break;
        now = Math.max(now, first);
        const batch = tasks.filter((t) => t.at <= now).sort((a, b) => (a.kind === b.kind ? a.seq - b.seq : a.kind === 'timer' ? -1 : 1));
        tasks = tasks.filter((t) => !batch.includes(t));
        for (const t of batch) {
          if (!t.dead) t.fn();
          await r.flush();
        }
      }
      now = target;
      await r.flush();
    },
  };
  const transport: LinkTransport<RigSocket> = {
    dial(epoch, signal, hooks) {
      r.dials.push(epoch);
      r.onDial(epoch);
      if (r.throwOn.has('dial')) throw new Error('dial threw');
      return new Promise((resolve, reject) => {
        r.schedule('io', r.dialMs, () => {
          if (r.blackhole || (signal.aborted && !r.answerAfterAbort)) return;
          if (r.dialFailure) return reject(r.dialFailure);
          const socket: RigSocket = { id: r.sockets.length + 1, epoch, open: true, hooks };
          r.sockets.push(socket);
          resolve({ socket, hello: { ...HELLO, tokenExpiresAt: r.tokenTtl === null ? null : now + r.tokenTtl } });
        });
      });
    },
    ping(socket) {
      r.pings++;
      if (r.throwOn.has('ping')) throw new Error('ping threw');
      return new Promise((resolve) => {
        if (!r.halfOpen) r.schedule('io', r.pingDelay(), () => resolve());
      });
    },
    close(socket) {
      socket.open = false;
      if (r.closeEchoes) socket.hooks.closed(1000);
      if (r.throwOn.has('close')) throw new Error('close threw');
    },
    renewToken: () =>
      r.autoRenew
        ? Promise.resolve({ expiresAt: now + (r.tokenTtl ?? 600_000) })
        : new Promise((resolve, reject) => r.renewals.push((v) => (v instanceof Error ? reject(v) : resolve(v)))),
  };
  const deps: LinkDeps<RigSocket> = {
    transport,
    now: () => now,
    setTimer: (fn, ms) => r.schedule('timer', ms, fn),
    random: () => r.rand(),
    net: () => r.net,
  };
  return Object.assign(r, { transport, deps });
}
