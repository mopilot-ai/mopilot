// An agent's "New versions" row, the reminder that "Off" silences, and the choice reaching the main process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { installNativeStub } from './support/ports/native.ts';

// the bridge's types for these calls
await import('../src/lib/native/harnessUpdates.ts');
await import('../src/lib/native/updates.ts');
const sent: string[][] = [];
installNativeStub({ harnessUpdates: { auto: async (kinds: string[]) => void sent.push(kinds) } });
const { createElement: h, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { useStore, setPrefs } = await import('../src/store/core.ts');
const { AgentUpdatesRow } = await import('../src/components/harness/AgentUpdatesRow.tsx');
const { UpdateAvailable } = await import('../src/components/harness/UpdateAvailable.tsx');
const { useHarnessUpdates } = await import('../src/harness/harnessUpdates.ts');
const { useAgentUpdatesSync } = await import('../src/session/updates.ts');

async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(() => root.render(node));
  return { host, unmount: async () => (await act(async () => root.unmount()), host.remove()) };
}
const info = (more: object = {}) =>
  ({ harness: 'claude', updatable: true, latest: '2.0.0', state: 'idle', blockedReason: null, ...more }) as any;

test('the row says what each choice does and keeps it per agent', async () => {
  setPrefs({ agentUpdates: undefined });
  const Sync = () => (useAgentUpdatesSync(), null);
  const sync = await mount(h(Sync));
  const m = await mount(h(AgentUpdatesRow, { kind: 'claude', label: 'Claude Code', info: info() }));
  const desc = () => m.host.querySelector('.settings-row-desc')!.textContent;
  const pick = async (name: string) => {
    await act(() => (m.host.querySelector('button[aria-label^="New versions of Claude Code"]') as HTMLElement).click());
    const item = [...document.querySelectorAll('[role^="menuitem"], [role="option"]')].find((e) =>
      e.textContent!.includes(name),
    ) as HTMLElement;
    await act(() => item.click());
  };
  assert.equal(desc(), 'Shows a note when a new version is out');
  assert.deepEqual(sent, []);
  await pick('Update by itself');
  assert.equal(desc(), 'Installs while none of its chats is running');
  assert.deepEqual(sent, [['claude']]);
  await pick('Off');
  assert.equal(desc(), 'No note about new versions');
  assert.deepEqual(sent.at(-1), []);
  await pick('Remind me');
  assert.deepEqual(useStore.getState().prefs.agentUpdates, {});
  await m.unmount();
  await sync.unmount();
});

test("an install MoPilot can't update says so, and Off silences the picker's note", async () => {
  setPrefs({ agentUpdates: { claude: 'auto' } });
  const m = await mount(h(AgentUpdatesRow, { kind: 'claude', label: 'Claude Code', info: info({ blockedReason: 'needs-admin' }) }));
  assert.equal(m.host.querySelector('.settings-row-desc')!.textContent, "MoPilot can't update this install by itself");
  await m.unmount();

  useHarnessUpdates.setState({ harnesses: [info()] });
  const note = await mount(h(UpdateAvailable, { kind: 'claude' }));
  assert.match(note.host.textContent!, /Update available: 2\.0\.0/);
  await act(() => setPrefs({ agentUpdates: { claude: 'off' } }));
  assert.equal(note.host.textContent, '');
  await note.unmount();
});
