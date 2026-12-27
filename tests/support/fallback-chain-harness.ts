// The real ChatController with the limit continuation and the fallback order on its hooks, a switcher that moves the chat's segment, and scripted harness starts, on the fake clock of limit-continuation-harness.ts.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup, tick, selectSegment, codex } from './controller/fixture.ts';
import { CHAT, SEGMENTS, clock } from './limit-continuation-harness.ts';
import { loginKey, type FallbackStep } from '../../shared/fallbackChain.mjs';

const require = createRequire(import.meta.url);
const { LimitContinuation, SETTLE_MS } = require('../../electron/session/limitContinue.cjs');
const { FallbackMoves } = require('../../electron/session/fallbackMoves.cjs');
const { HarnessRests } = require('../../electron/session/harnessRests.cjs');

export const step = (harness: string, account: string | null = null): FallbackStep => ({ harness, account });
export { CHAT };

interface Opts {
  kind?: string;
  steps?: FallbackStep[];
  /** accounts per harness, the first active */
  accounts?: Record<string, string[]>;
  resume?: boolean;
}

export async function chain(o: Opts = {}) {
  const h = setup();
  const kind = o.kind ?? 'codex';
  selectSegment(h.c, h.chats, CHAT, SEGMENTS[kind]);
  const world = {
    on: o.steps ?? [step('claude'), step('acp:kimi')],
    eligible: true,
    exhausted: true,
    poolMoves: true,
    resume: o.resume ?? true,
    accounts: { ...(o.accounts ?? {}) } as Record<string, string[]>,
    pinned: {} as Record<string, string>,
    unfit: new Set<string>(),
    /** logins (loginKey) the user paused from automatic switching */
    paused: new Set<string>(),
    /** fraction of usage left per harness */
    left: {} as Record<string, number | null>,
    resetAt: null as number | null,
    /** harness (or "harness/account") whose start fails with this error */
    broken: {} as Record<string, string>,
    /** harness whose switch cannot settle */
    noSwitch: {} as Record<string, string>,
    fitting: undefined as undefined | (() => Promise<void>),
    folderGone: false,
  };
  const started: { harness: string; account: string | null; text: string }[] = [];
  const pins: string[] = [];
  const notes: any[] = [];
  const changes: string[] = [];
  const switches: any[] = [];
  const account = (harness: string) => world.pinned[harness] ?? world.accounts[harness]?.[0] ?? null;
  const start = (harness: string) => async (_chat: string, _ref: any, item: any) => {
    const who = account(harness);
    const error = world.broken[`${harness}/${who}`] ?? world.broken[harness];
    if (error) return { started: false, error };
    started.push({ harness, account: who, text: item.text });
    if (item.opts?.note) notes.push(item.opts.note);
    return { started: true };
  };
  h.c.codex.startTurn = start('codex');
  h.c.claudeTurns.startTurn = start('claude');
  h.c.acpTurns.startTurn = (chatId: string, ref: any, item: any) => start(ref.kind)(chatId, ref, item);
  h.c.switcher = {
    perform: async (chatId: string, ps: any) => {
      switches.push(ps);
      const error = world.noSwitch[ps.harness];
      if (error) return { ready: false, error };
      if (ps.account) world.pinned[ps.harness] = ps.account;
      const segments = h.chats.record(chatId).segments;
      h.chats.setSegments(chatId, [
        ...segments.map((s: any, i: number) => (i === segments.length - 1 ? { ...s, count: 1 } : s)),
        { harness: ps.harness, nativeId: `native-${switches.length}`, start: segments.length, count: null },
      ]);
      h.c.invalidate();
      return { ready: true };
    },
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chain-'));
  const rests = new HarnessRests({ file: path.join(dir, 'rests.json') });
  const abort = new AbortController();
  const moves = new FallbackMoves({
    controller: h.c,
    chats: h.chats,
    rests,
    steps: () => world.on,
    paused: (key: string) => world.paused.has(key),
    eligible: () => world.eligible,
    pinnedOf: () => world.pinned[h.c.ref(CHAT).kind] ?? null,
    loginOf: () => account(h.c.ref(CHAT).kind),
    poolMoves: () => world.poolMoves,
    activeAccount: (harness: string) => world.accounts[harness]?.[0] ?? null,
    pin: (_chat: string, harness: string, id: string | null) => {
      pins.push(`${harness}/${id}`);
      if (id) world.pinned[harness] = id;
      else delete world.pinned[harness];
    },
    fit: async (_chat: string, s: FallbackStep) => {
      await world.fitting?.();
      return world.unfit.has(s.harness) ? null : { billing: 'subscription' };
    },
    capacity: (harness: string) => world.left[harness] ?? null,
    resetAt: () => world.resetAt,
    label: (s: FallbackStep) => (s.account ? `${s.harness} (${s.account})` : s.harness),
    changed: (id: string) => changes.push(id),
    folderGone: async () => world.folderGone,
    ...(kind === 'codex' ? { prefs: () => ({}) } : {}),
  });
  const limit = new LimitContinuation({
    controller: h.c,
    signal: abort.signal,
    resumeEnabled: () => world.resume,
    switchEnabled: () => false,
    exhausted: () => world.exhausted,
    choose: async () => null,
    resetAt: () => world.resetAt,
    send: (chatId: string, item: any) => h.c.send(chatId, item, null, true),
    make: (_chat: string, text: string, show: { title: string }) => ({
      id: `own-${crypto.randomUUID()}`,
      text,
      show,
      attachments: [],
      opts: { human: false },
    }),
    chain: moves,
  });
  const flush = async () => {
    for (let i = 0; i < 20; i++) await tick();
  };
  const send = async (text = 'work') => {
    const result = await h.c.send(CHAT, { id: crypto.randomUUID(), text, opts: { human: true } }, null, true);
    await flush();
    return result;
  };
  /** The running turn ends: an answer, or a failure the harness reported. */
  const end = async (failure?: { signal?: unknown; message?: string }) => {
    if (failure) h.c.onFailure(CHAT, failure);
    h.c.end(CHAT, { outcome: failure ? 'failed' : 'completed' });
    await flush();
    clock.advance(SETTLE_MS);
    await flush();
  };
  return {
    ...h,
    world,
    rests,
    moves,
    limit,
    abort,
    started,
    pins,
    notes,
    switches,
    changes,
    send,
    end,
    flush,
    kind: () => h.c.ref(CHAT).kind as string,
    record: () => h.chats.record(CHAT).meta.fallback ?? null,
    resting: (s: FallbackStep) => rests.active(loginKey(s))?.reason ?? null,
    state: () => h.s(CHAT),
    patch: (p: object) => h.state.patch(CHAT, p),
    codexError: async (codexErrorInfo: unknown, message = 'failed') => {
      h.c.onCodexMessage(
        codex('turn/completed', {
          threadId: 'native-thread',
          turn: { id: h.s(CHAT).activeTurn?.id, status: 'failed', error: { message, codexErrorInfo } },
        }),
      );
      await flush();
      clock.advance(SETTLE_MS);
      await flush();
    },
  };
}
