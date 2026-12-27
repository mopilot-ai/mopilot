// A real chat store and a stand-in SwitchRunner for the tests of a move (electron/session/chatMove.cjs).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createChatMove } = require('../../electron/session/chatMove.cjs');
const { ChatsStore } = require('../../electron/platform/chats.cjs');

export const TO = { projectId: 'p2', cwd: os.tmpdir(), from: 'Alpha', to: 'Beta' };
export const turn = (id: string) => ({ id, status: 'completed', items: [] });

/** A real chat store with a runner whose sessions are `turns` turns long. */
export function world(
  t: any,
  kind = 'codex',
  o: {
    turns?: number;
    copy?: any;
    remote?: boolean;
    runner?: any;
    isFolder?: any;
    discard?: any;
    commandRunning?: any;
    limitMs?: number;
  } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-move-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const chats = new ChatsStore(path.join(dir, 'threads'), { legacyMirror: false });
  chats.commit(chats.record('chat'));
  const seg = { kind, nativeId: 'old', instance: null, provider: null, model: 'm', start: 0, count: null };
  chats.commit({ ...chats.record('chat'), segments: [seg] });
  const log: any[] = [];
  const session: any = { turn: 'idle', queue: [], tasks: [] };
  const count = o.turns ?? 2;
  const runner: any = {
    ref: () => {
      const s = chats.record('chat').segments.at(-1);
      return { kind: s.kind, id: s.nativeId, key: `${s.kind}:${s.nativeId}` };
    },
    workspaceOf: () => null,
    pendingContinue: () => null,
    prefs: () => ({}),
    label: (k: string) => k,
    toast: (_level: string, text: string) => log.push(['toast', text]),
    acpHost: {
      emitEvent: (e: any) => log.push(['acp', e.kind]),
      items: { readAsync: async () => [], append() {} },
      reapplySettings: async () => [],
      chats: new Map(),
      remove: (key: string) => key.startsWith('acp:') && log.push(['remove', key]),
      now: () => 0,
    },
    acpQuirks: { describe: () => null },
    chatTurns: async () => ({
      segs: chats.record('chat').segments.map((s: any) => ({ ...s })),
      cwd: '/work/alpha',
      failed: [],
      turns: Array.from({ length: count }, (_, i) => turn(`t${i + 1}`)),
    }),
    claim: (key: string) => log.push(['claim', key]),
    unclaim: (key: string) => log.push(['unclaim', key]),
    startNative: async (_c: string, _k: string, cwd: string, _m: any, claimed: string[]) => {
      log.push(['start', cwd]);
      claimed.push(`${kind}:new`);
      const chat = kind.startsWith('acp:') ? { chat: { key: `${kind}:new`, agent: {}, state: {} } } : {};
      return { nativeId: 'new', fresh: kind === 'claude', ...chat };
    },
    handoff: async (input: any) => (log.push(['handoff', input.turns.length]), 'THE CONVERSATION'),
    invalidate: () => log.push(['invalidate']),
    segmentEnded: (e: any) => log.push(['ended', e.from.key, e.to.key]),
    changed: () => log.push(['changed']),
    ...o.runner,
  };
  const controller = { state: { get: () => session }, remote: { owns: () => !!o.remote }, drain: () => undefined };
  const mover = createChatMove({
    runner: () => runner,
    chats: () => chats,
    controller: () => controller,
    copy: o.copy ?? { codex: async (id: string, cwd: string) => (log.push(['copy', id, cwd]), 'copied') },
    ...(o.isFolder ? { isFolder: o.isFolder } : {}),
    ...(o.discard ? { discard: o.discard } : {}),
    ...(o.commandRunning ? { commandRunning: o.commandRunning } : {}),
    ...(o.limitMs ? { limitMs: o.limitMs } : {}),
  });
  return { chats, mover, log, session, runner, record: () => chats.record('chat') };
}
