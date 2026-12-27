// The real panel start gives a chat the command line starts its own access (`cap`) before its first message, without touching the user's default, and tells the command line the chat's id as soon as it exists (electron/app/chromePanel.cjs, chromePanelCap.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createChromePanel, projectsFileOf } = require('../electron/app/chromePanel.cjs');
const { ChatController } = require('../electron/session/controller.cjs');
const { SessionStore } = require('../electron/session/state.cjs');

function fixture(kind: string, acpHost: any = null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-start-cap-'));
  const records = new Map<string, any>();
  const chats = {
    records,
    patchMeta: (id: string, patch: any) => {
      const row = records.get(id) ?? { id, segments: [{ kind, nativeId: id }], meta: {} };
      row.meta = { ...row.meta, ...patch };
      records.set(id, row);
      return true;
    },
    record: (id: string) => records.get(id),
  };
  const state = new SessionStore();
  const controller = new ChatController({ state, chats, codex: {}, claudeTurns: {}, acpTurns: {} });
  const prefs: any = { permission: 'full-access' };
  const patched: any[] = [];
  const sentWith: any[] = [];
  const live: any = {
    chats,
    controller,
    sessions: state,
    acpHost,
    patchPrefs: (p: any) => (patched.push(p), Object.assign(prefs, p)),
    acpAdmission: { admitted: () => true, list: () => [{ id: 'fake', state: 'admitted', catalog: {} }] },
    acpTurns: { catalog: () => ({}) },
    peerRuntime: { readReference: async () => ({ turns: [], earlierContentOmitted: false }) },
  };
  const panel = createChromePanel({
    live,
    sources: {},
    prefs: () => prefs,
    home: dir,
    projectsFile: projectsFileOf(dir),
    usable: async () => true,
    starter: {
      prefs: () => prefs,
      chats,
      codexThread: async () => ({ id: 'codex-local' }),
      claudeSession: () => {},
      acpSession: (id: string) => void records.set(id, { id, segments: [{ kind, nativeId: id }], meta: {} }),
      started: () => {},
    },
    send: async (id: string) => (sentWith.push(records.get(id)?.meta?.config?.permission), { action: 'started', id: 'input' }),
    open: () => {},
  });
  return { dir, panel, prefs, patched, sentWith, records };
}

for (const kind of ['claude', 'codex']) {
  test(`${kind}: a chat started with a cap has it in its own settings before its first message, and the default never moves`, async (t) => {
    const f = fixture(kind);
    t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
    const created: string[] = [];
    const got: string[] = [];
    await f.panel.service.ops.start({
      harness: kind,
      text: 'hi',
      projectId: null,
      attachments: [],
      skills: [],
      cap: { permission: 'auto-review', created: (id: string) => created.push(id), got: (r: string) => got.push(r) },
    });
    assert.equal(created.length, 1);
    assert.deepEqual(got, ['auto-review']);
    assert.deepEqual(f.sentWith, ['auto-review'], 'in place when the first message is sent');
    assert.deepEqual(f.patched, []);
    assert.equal(f.prefs.permission, 'full-access');
  });
}

test('an agent over ACP is capped on its live session before the message; a refusal leaves the id for the caller to remove the chat', async (t) => {
  const set: any[] = [];
  const chat: any = {
    key: 'k',
    harness: 'fake',
    state: { modes: { currentModeId: 'yolo', availableModes: [{ id: 'yolo' }, { id: 'ask' }] } },
  };
  const host = {
    ensure: async () => chat,
    items: { readAsync: async () => [] },
    assertChatCurrent: () => {},
    quirksOf: () => ({ anchors: { yolo: 'full', ask: 'ask' } }),
    setMode: async (...a: any[]) => set.push(a),
  };
  const f = fixture('acp:fake', host);
  t.after(() => fs.rmSync(f.dir, { recursive: true, force: true }));
  const got: string[] = [];
  await f.panel.service.ops.start({
    harness: 'acp:fake',
    text: 'hi',
    projectId: null,
    attachments: [],
    skills: [],
    cap: { permission: 'auto-review', got: (r: string) => got.push(r) },
  });
  assert.equal(set.length, 1);
  assert.equal(set[0][1], 'ask');
  assert.deepEqual(got, ['default']);
  assert.deepEqual(f.patched, []);
  // no mode can be limited: the start fails before any message, the chat's id was told
  chat.state = {};
  let id = '';
  await assert.rejects(
    f.panel.service.ops.start({
      harness: 'acp:fake',
      text: 'again',
      projectId: null,
      attachments: [],
      skills: [],
      cap: { permission: 'auto-review', created: (c: string) => (id = c) },
    }),
    (e: any) => e.code === 'permission_unknown',
  );
  assert.ok(id);
  assert.equal(f.sentWith.length, 1, 'no message of the refused start was sent');
});
