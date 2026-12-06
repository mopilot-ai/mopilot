// The agents the machine's Harness menu lists (shared/host/machineLine.mjs shownWithWanted): the installed ones, Claude Code and Codex, and the wanted one, each once.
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

test('with no wanted agent the menu lists only the installed agents and the core ones: no other missing agent', () => {
  assert.deepEqual(ids(shownWithWanted(reported, null)), ['claude', 'codex', 'gemini']);
});

test("a wanted agent the Host reports missing is listed with the Host's own words", () => {
  const shown = shownWithWanted(reported, { id: 'opencode', label: 'OpenCode' });
  assert.deepEqual(ids(shown), ['claude', 'codex', 'gemini', 'opencode']);
  assert.equal(shown[3], reported[2]);
});

test('a wanted agent the Host does not name is listed as missing', () => {
  const shown = shownWithWanted(reported, { id: 'kimi', label: 'Kimi' });
  assert.deepEqual(shown[3], { id: 'kimi', label: 'Kimi', state: 'missing', reason: '' });
});

test('a wanted agent already shown is listed once, and a wanted test agent never', () => {
  assert.deepEqual(ids(shownWithWanted(reported, { id: 'gemini', label: 'Gemini' })), ['claude', 'codex', 'gemini']);
  assert.deepEqual(ids(shownWithWanted(reported, { id: 'fake', label: 'fake' })), ['claude', 'codex', 'gemini']);
});

test('a machine that has reported nothing invents no rows', () => {
  assert.deepEqual(shownWithWanted([], { id: 'kimi', label: 'Kimi' }), []);
});
