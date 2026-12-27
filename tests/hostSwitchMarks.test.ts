// What a Host marks on each move it settles (host/src/hostSwitch.mjs): a change of agent is one nobody confirmed (auto), a chat continued from another Host is not a change of agent and keeps its record as sent, and a move the chat's access dropped is told to the Host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHostSwitcher } from '../host/src/hostSwitch.mjs';

const require = createRequire(import.meta.url);
const { SwitchRunner } = require('../electron/session/switch.cjs');

function world(result: any) {
  const seen: any[] = [];
  const told: any[] = [];
  const dropped: string[] = [];
  const original = SwitchRunner.prototype.perform;
  SwitchRunner.prototype.perform = async (_chatId: string, ps: any) => (seen.push(ps), result);
  const runner = createHostSwitcher({
    chats: {} as any,
    controller: () => ({ ref: () => ({ kind: 'claude' }) }) as any,
    claude: {} as any,
    codex: {} as any,
    acpHost: {} as any,
    home: '/h',
    emit: () => {},
    settled: () => {},
    dropped: (id: string) => dropped.push(id),
    told: (id: string, note: any) => told.push([id, note.from, note.to, note.text]),
    log: () => {},
  } as any);
  return { runner, seen, told, dropped, restore: () => (SwitchRunner.prototype.perform = original) };
}

test('a change of agent on a Host is marked as one nobody confirmed, a continued chat is left as sent, and an own mark stays', async () => {
  const w = world({ ready: true, note: { text: 'Claude Code → Codex' } });
  try {
    await w.runner.perform('c', { harness: 'codex' }, null);
    await w.runner.perform('c', { harness: 'codex', auto: 'step' }, null);
    await w.runner.perform('c', { harness: 'codex', continue: true }, null);
    assert.deepEqual(
      w.seen.map((ps) => ps.auto),
      [true, 'step', undefined],
    );
    assert.deepEqual(w.told, [
      ['c', 'claude', 'codex', 'Claude Code → Codex'],
      ['c', 'claude', 'codex', 'Claude Code → Codex'],
    ]);
    assert.deepEqual(w.dropped, []);
  } finally {
    w.restore();
  }
});

test('a move the chat’s access dropped is told to the Host and writes no divider', async () => {
  const w = world({ ready: true, dropped: true });
  try {
    await w.runner.perform('c', { harness: 'codex' }, null);
    assert.deepEqual(w.dropped, ['c']);
    assert.deepEqual(w.told, []);
  } finally {
    w.restore();
  }
});
