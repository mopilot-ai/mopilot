// The ACP host, session store, chat controller and switch runner wired together without an app window, for tests of in-place switches.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fakeSpawn, INIT } from './electron-acp-fake.ts';

const require = createRequire(import.meta.url);
const { SwitchRunner } = require('../../electron/session/switch.cjs');
const acpQuirks = require('../../electron/harness/quirks/index.cjs');
const { AcpHost } = require('../../electron/harness/acp.cjs');
const { AcpTurns } = require('../../electron/harness/acpTurns.cjs');
const { SessionStore } = require('../../electron/session/state.cjs');
const { ChatController } = require('../../electron/session/controller.cjs');
const { adapterSettings } = require('../../electron/session/adapterSettings.cjs');
const { ChatsStore, ItemsLog } = require('../../electron/platform/chats.cjs');

export function setup(
  t: any,
  o: {
    load?: boolean;
    failLoad?: boolean;
    partialLoadFailure?: boolean;
    replaySettings?: boolean;
    responseSettings?: boolean;
    newSession?: () => Promise<any>;
    setConfig?: (p: any) => any;
    setMode?: (p: any) => any;
    linked?: boolean;
    isolated?: boolean;
    anchors?: Record<string, string>;
    plan?: { configOption: string; value: string };
    modes?: any;
    livePermission?: string;
    flags?: string[];
    unlabeled?: boolean;
    ceiling?: () => string | undefined;
    /** the app's prefs beyond the world's own (Settings → General) */
    prefs?: Record<string, unknown>;
    changed?: () => void;
  } = {},
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acp-switch-lifecycle-'));
  const chats = new ChatsStore(path.join(dir, 'threads'), { legacyMirror: false });
  const items = new ItemsLog(path.join(dir, 'items'));
  const state = new SessionStore();
  const events: any[] = [];
  let sequence = 0;
  const modes = o.modes ?? { currentModeId: 'ask', availableModes: [{ id: 'ask', name: 'Ask' }] };
  const sp = fakeSpawn({
    initialize: () => INIT({ loadSession: !!o.load }),
    'session/new': async () => (o.newSession ? o.newSession() : { sessionId: `native-${++sequence}`, modes }),
    'session/load': (p, proc) => {
      if (o.failLoad && p.sessionId === 'old-native') throw new Error('Session expired');
      proc.notify('session/update', {
        sessionId: p.sessionId,
        update: { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'restored' }] },
      });
      if (o.partialLoadFailure) {
        proc.notify('session/update', {
          sessionId: p.sessionId,
          update: { sessionUpdate: 'config_option_update', configOptions: [{ id: 'model', currentValue: 'retired-model' }] },
        });
        proc.notify('session/update', { sessionId: p.sessionId, update: { sessionUpdate: 'usage_update', used: 99, size: 100 } });
        throw new Error('Load failed after partial replay');
      }
      if (o.replaySettings) {
        proc.notify('session/update', {
          sessionId: p.sessionId,
          update: { sessionUpdate: 'config_option_update', configOptions: [{ id: 'model', currentValue: 'native-choice' }] },
        });
        proc.notify('session/update', { sessionId: p.sessionId, update: { sessionUpdate: 'current_mode_update', currentModeId: 'ask' } });
        return o.responseSettings ? { modes, configOptions: [{ id: 'model', currentValue: 'response-choice' }] } : {};
      }
      return { sessionId: p.sessionId, modes };
    },
    'session/prompt': () => ({ stopReason: 'end_turn' }),
    // an isolated (MoMo) chat's mode is pinned: the real guard (electron/harness/acp/isolation.cjs guardSetting) refuses
    // any change, which switchPermission.cjs must never attempt in the first place (#6336 A1 review)
    'session/set_mode': (p: any) => {
      if (o.isolated) throw new Error("MoMo's chats keep their own mode");
      return o.setMode ? o.setMode(p) : {};
    },
    'session/set_config_option': (p) => {
      if (o.isolated) throw new Error("MoMo's chats keep their own mode");
      return o.setConfig ? o.setConfig(p) : {};
    },
  });
  let controller: any;
  const host = new AcpHost({
    items,
    ids: ['opencode', 'kimi'],
    quirks: (id: string) => ({ label: id, args: ['acp'], anchors: o.anchors ?? { ask: 'ask' } }),
    resolveBin: () => '/fake-agent',
    env: () => ({}),
    spawnFn: sp.spawnFn,
    tools: {
      prepare: async (key: string, opts: any) => {
        assert.equal(controller.chatOf(key), opts.chatId, 'tool listing sees the stable owner before session/new');
        return { mcpServers: [], serverName: 'sage_switch' };
      },
      admission: async () => true,
      end() {},
    },
  });
  const sent: any[] = [];
  const runner = new SwitchRunner({
    chats,
    acpHost: host,
    // the test's anchors, as the host's quirks above carry them
    acpQuirks: {
      ...acpQuirks,
      describe: (id: string) => ({
        ...acpQuirks.describe(id),
        ...(o.anchors ? { anchors: o.anchors } : {}),
        ...(o.plan ? { plan: o.plan } : {}),
        ...(o.unlabeled ? { label: undefined } : {}),
      }),
    },
    ref: (id: string) => controller.ref(id),
    claim: (key: string, id: string) => controller.claim(key, id),
    unclaim: (key: string, id: string) => controller.unclaim(key, id),
    invalidate: () => controller.invalidate(),
    changed: o.changed ?? (() => undefined),
    prefs: () => ({ permission: 'default', permissionMax: o.ceiling?.(), ...o.prefs }),
    flag: (key: string) => !!o.flags?.includes(key),
    isolated: () => !!o.isolated,
    home: '/home/me',
    emit: (e: any) => events.push(e),
    permissionParams: () => ({}),
    sessions: { get: () => (o.livePermission ? { permission: o.livePermission } : undefined) },
    git: { info: async () => null, status: async () => null },
    codex: {
      cwdOf: () => '/repo',
      ensureResumed: async () => {},
      threadTurns: async () => ({ data: [], nextCursor: null }),
      startThread: async () => ({ thread: { id: 'cx' } }),
    },
    claude: { isFresh: () => true, cwdOf: () => '/repo', registerSession() {} },
  });
  const saved = adapterSettings({ chats, orchestrator: { journal: { child: () => (o.linked ? { parentId: 'parent' } : null) } } });
  const acpTurns = new AcpTurns({
    savedSettings: saved.acpSettings,
    send: (...args: any[]) => controller.acpSend(...args),
    readImage: async () => null,
    rename() {},
    named: () => true,
    emit: (e: any) => (events.push(e), true),
    turnCheck: (id: string) => controller.turnCheck(id),
  });
  const adapter = {
    stopTurn: async () => true,
    startTurn: async (_chat: string, ref: any, item: any) => (sent.push({ ref, item }), { started: true, turnId: item.id }),
  };
  controller = new ChatController({ chats, state, switcher: runner, acp: host, acpTurns, codex: adapter, claudeTurns: adapter });
  host.on('event', (e: any) => {
    events.push(e);
    controller.onAcpEvent(e);
  });
  t.after(async () => {
    host.closeAll();
    await items.drain();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { controller, runner, chats, state, host, items, sp, events, sent };
}

export const choose = (state: any, chat: string, harness: string) =>
  state.patch(chat, { pendingSwitch: { harness, model: '', modelLabel: '', mode: 'auto' } });
export const message = (id: string) => ({ id, text: `message ${id}`, opts: { human: true } });
