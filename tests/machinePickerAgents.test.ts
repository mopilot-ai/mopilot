// The agents the machine's Harness menu lists (shared/host/machineLine.mjs shownWithWanted): the installed ones, the wanted one, and the ones added on This Mac, each once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shownWithWanted } from '../shared/host/machineLine.mjs';

const reported = [
  { id: 'claude', label: 'Claude Code', state: 'ready' as const },
  { id: 'codex', label: 'Codex', state: 'missing' as const, reason: '' },
  { id: 'opencode', label: 'opencode', state: 'missing' as const, reason: 'Not installed on Box' },
  { id: 'gemini', label: 'Gemini', state: 'signin' as const, reason: '' },
];
const ids = (list: { id: string }[]) => list.map((a) => a.id);

test("with no wanted agent, This Mac's added agents follow the shown ones: reported ones as reported, unnamed ones as missing, test agents never", () => {
  const own = [
    { id: 'opencode', label: 'OpenCode' },
    { id: 'antigravity', label: 'Antigravity' },
    { id: 'gemini', label: 'Gemini' },
    { id: 'fake', label: 'fake' },
  ];
  const shown = shownWithWanted(reported, null, own);
  assert.deepEqual(ids(shown), ['claude', 'codex', 'gemini', 'opencode', 'antigravity']);
  assert.equal(shown[3], reported[2], "the Host's own entry, with its words");
  assert.deepEqual(shown[4], { id: 'antigravity', label: 'Antigravity', state: 'missing', reason: '' });
});

test('the wanted agent comes before the added ones and is listed once', () => {
  const shown = shownWithWanted(reported, { id: 'kimi', label: 'Kimi' }, [
    { id: 'kimi', label: 'Kimi' },
    { id: 'opencode', label: 'opencode' },
  ]);
  assert.deepEqual(ids(shown), ['claude', 'codex', 'gemini', 'kimi', 'opencode']);
});

test('a machine that has reported nothing invents no rows', () => {
  assert.deepEqual(shownWithWanted([], { id: 'kimi', label: 'Kimi' }, [{ id: 'opencode', label: 'opencode' }]), []);
});
