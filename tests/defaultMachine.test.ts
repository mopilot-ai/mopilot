// Where new chats start: Settings' machine wins over the last Run on choice, and gives way to this computer when it can't take a chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement } from 'react';
import { render, click, flush, popoverExports } from './support/shell-chrome-kit.ts';
import { mockSource } from './support/stubs.ts';
import { cannotStart } from '../src/lib/defaultMachine.ts';
import { loadPrefs, rememberedNewChatHost } from '../src/store/types.ts';

const state: any = { prefs: { newChatMachine: null } };
let machines: any[] = [];
let resolved = true;
const saved: unknown[] = [];
const dropped: unknown[] = [];
let pick: any = null;
const useStore = Object.assign((p: (s: any) => unknown) => p(state), { getState: () => state });
mockSource('src/store/core.ts', { useStore, setPrefs: (patch: any) => (saved.push(patch), Object.assign(state.prefs, patch)) });
mockSource('src/lib/hostMachines.ts', { useHostMachines: () => ({ machines, resolved }) });
mockSource('src/components/ui/Popover.tsx', popoverExports);
mockSource('src/store/projects.ts', { newChatHostPick: () => pick });
mockSource('src/store/repositoryDraft.ts', { dropNewChatHost: (p: unknown) => dropped.push(p) });
mockSource('src/components/composer/HostAwayStrip.tsx', { MachineAwayStrip: () => null });
const { NewChatMachineRow } = await import('../src/components/pages/settings/NewChatMachineRow.tsx');
const { NewChatHostAwayStrip } = await import('../src/components/composer/NewChatHostAwayStrip.tsx');

const machine = (id: string, status = 'online', agents: any[] = []) => ({ id, name: `Mac ${id}`, status, agents });

test('the chosen machine wins over the last Run on choice; this computer and nothing chosen keep theirs', () => {
  const prefs: any = { lastNewChatHost: { id: 'b', name: 'B' }, hostFolders: { a: '/a' }, newChatMachine: null };
  assert.equal(rememberedNewChatHost(prefs)?.id, 'b');
  assert.deepEqual([rememberedNewChatHost({ ...prefs, newChatMachine: { id: 'a', name: 'A' } })?.path], ['/a']);
  assert.equal(rememberedNewChatHost({ ...prefs, newChatMachine: { id: 'local', name: 'This computer' } }), null);
});

test('a saved choice that is not a machine is dropped', () => {
  for (const bad of [undefined, 'x', { id: '' }, { id: 'a' }, { id: 3, name: 'A' }])
    assert.equal(loadPrefs({ newChatMachine: bad } as never).newChatMachine, null);
  assert.deepEqual(loadPrefs({ newChatMachine: { id: 'a', name: 'A', extra: 1 } } as never).newChatMachine, { id: 'a', name: 'A' });
});

test('a machine that is gone, away or signed out of every agent takes no chat', () => {
  assert.equal(cannotStart(undefined), true);
  assert.equal(cannotStart(machine('a', 'offline') as never), true);
  assert.equal(cannotStart(machine('a') as never), false);
  const agent = (state: string) => ({ id: 'claude', label: 'Claude Code', state, reason: '' });
  assert.equal(cannotStart(machine('a', 'online', [agent('signin')]) as never), true);
  assert.equal(cannotStart(machine('a', 'online', [agent('ready')]) as never), false);
});

test('the row offers the last choice, this computer and each machine, and keeps a removed one named', async () => {
  const empty = await render(createElement(NewChatMachineRow));
  assert.equal(empty.host.textContent, '');
  await empty.unmount();
  machines = [machine('a')];
  const v = await render(createElement(NewChatMachineRow));
  // a chat in a project keeps its own place, and the row says which chats this is about
  assert.ok(v.host.textContent!.includes('For chats without a project.'));
  const item = (label: string) => [...v.host.querySelectorAll('button')].filter((b) => b.textContent?.includes(label)).at(-1);
  for (const label of ['Mac a', 'This computer', 'Last used']) {
    await click(v.host.querySelector('.select-btn'));
    await click(item(label));
    await v.rerender(createElement(NewChatMachineRow, { key: label }));
  }
  assert.deepEqual(saved, [
    { newChatMachine: { id: 'a', name: 'Mac a' } },
    { newChatMachine: { id: 'local', name: 'This computer' } },
    { newChatMachine: null },
  ]);
  await v.unmount();
  state.prefs.newChatMachine = { id: 'gone', name: 'Old Mac' };
  machines = [];
  const gone = await render(createElement(NewChatMachineRow));
  assert.ok(gone.host.textContent!.includes('Old Mac'));
  await gone.unmount();
});

test('an offline default falls back to this computer; a pick the person made stays', async () => {
  state.prefs.newChatMachine = { id: 'a', name: 'Mac a' };
  machines = [machine('a', 'offline')];
  for (const next of [null, { id: 'a' }, { id: 'b', remembered: true }]) {
    pick = next;
    const v = await render(createElement(NewChatHostAwayStrip));
    await flush();
    await v.unmount();
  }
  assert.equal(dropped.length, 0);
  pick = { id: 'a', remembered: true };
  const v = await render(createElement(NewChatHostAwayStrip));
  await flush();
  assert.deepEqual(dropped, [pick]);
  await v.unmount();
  // no machine list yet says nothing about the machine
  machines = [];
  resolved = false;
  const w = await render(createElement(NewChatHostAwayStrip));
  await w.unmount();
  assert.equal(dropped.length, 1);
});
