// The folders a bot remembers its owner naming are listed in its Settings, each with Remove; a proposal card names the folder a bot's worker starts in; only what a person typed is marked typed on the way in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import './support/dom.ts';
import { render, flush } from './support/pages-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const require = createRequire(import.meta.url);
const { typed } = require('../electron/app/chromePanelInput.cjs');
const { createElement: h, act } = await import('react');

const useStore = Object.assign(() => undefined, { subscribe: () => () => {}, getState: () => ({}) });
stubStore({ toast: () => {}, useStore, getState: () => ({}) });
const saved: unknown[] = [];
installNativeStub({
  molly: {
    state: async () => ({ ok: true, bots: [], toolServers: [] }),
    onChanged: () => () => {},
    settings: async (id: string, patch: unknown) => (saved.push([id, patch]), { ok: true }),
  },
});
const { BotTools } = await import('../src/components/bots/BotTools.tsx');

test('each folder the owner named has a row with Remove, and none shows no group', async () => {
  const bot = (folders: string[]) => ({ id: 'b1', settings: { tools: [], events: [], folders } });
  const view = await render(h(BotTools, { bot: bot(['/work/a', '/work/b']) as never }));
  await flush();
  assert.match(view.host.textContent ?? '', /Folders you named.*\/work\/a.*\/work\/b/);
  await act(async () => view.host.querySelector<HTMLButtonElement>('[aria-label="Remove /work/a"]')!.click());
  await flush();
  assert.deepEqual(saved, [['b1', { folders: ['/work/b'] }]]);
  await view.unmount();
  const none = await render(h(BotTools, { bot: bot([]) as never }));
  assert.doesNotMatch(none.host.textContent ?? '', /Folders you named/);
  await none.unmount();
});

test('what a person typed in the panel or on a phone is marked typed', () => {
  const files = { take: () => [] } as never;
  const input = typed({ text: 'in /work/a', model: null, effort: null, attachments: [] }, files, [], []);
  assert.deepEqual(input.opts, { human: true, typed: true });
});

test("a session card says the project whose folder a bot's worker shares", async () => {
  const { startedFallback } = await import('../src/components/thread/TaskProposalCard.tsx');
  const call = { kind: 'started' as const, chatId: 'c', title: 'T', name: 'n', context: 'fresh', fallback: null, error: null, queued: 0 };
  assert.equal(startedFallback({ ...call, worktree: false, project: 'Shop' }), 'n · in Shop, from a brief');
  assert.equal(startedFallback({ ...call, worktree: false }), 'n · in this folder, from a brief');
});
