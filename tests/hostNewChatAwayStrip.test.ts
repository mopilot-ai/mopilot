// The new chat's offline strip (src/components/composer/NewChatHostAwayStrip.tsx, wired in ComposerStrips): a chat sent to a machine whose Host is down says the machine row's words and offers its action, not only "Starting chat".
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h, act } from 'react';
import './support/dom.ts';
import { render, one } from './support/shell-panels-kit.ts';
import { mockSource } from './support/stubs.ts';
import { fakeNative } from './support/ports/native.ts';
import { installNative } from '../src/lib/native.ts';

let pick: { id: string; name: string; path: string } | null = null;
let machines: { id: string; name: string; status: string; [k: string]: unknown }[] = [];
mockSource('src/store/core.ts', { useStore: (sel: (s: object) => unknown) => sel({ prefs: {} }), toast: () => undefined });
mockSource('src/store/projects.ts', { newChatHostPick: () => pick });
mockSource('src/store/repositoryDraft.ts', { dropNewChatHost: () => undefined });
mockSource('src/lib/hostMachines.ts', { useHostMachines: () => ({ machines, resolved: true }) });
mockSource('src/lib/hostChats.ts', {
  useHostChats: () => ({ owners: new Map(), status: 'ready', answered: true }),
  machineOfChat: () => '',
});
// the other strips have their own tests; a new chat draws none of the chat-only ones
const none = () => null;
mockSource('src/components/composer/HostSigninCard.tsx', { HostSigninCard: none });
mockSource('src/components/composer/HostAttentionStrip.tsx', { HostLineStrip: none });
mockSource('src/components/thread/BlockedStrip.tsx', { BlockedStrip: none });
mockSource('src/components/thread/BrowserCredentialSheet.tsx', { BrowserCredentialSheet: none });
mockSource('src/components/thread/HandoffStrip.tsx', { HandoffStrip: none });
mockSource('src/components/composer/GitSignInNote.tsx', { GitSignInNote: none });
mockSource('src/components/composer/WorktreeSetupCard.tsx', { WorktreeSetupCard: none });
mockSource('src/components/composer/ErrandStrip.tsx', { ErrandStrip: none });
mockSource('src/components/composer/IdleCacheNotice.tsx', { IdleCacheNotice: none });
mockSource('src/components/composer/ChromePickStrip.tsx', { ChromePickStrip: none });
const { ComposerStrips } = await import('../src/components/composer/ComposerStrips.tsx');

const BOX = { id: 'ssh:wsl', name: 'LAPTOP', status: 'online' };
const STOPPED = {
  ...BOX,
  status: 'offline',
  note: 'The machine answers over ssh, but its Host does not.',
  hostStopped: true,
  waitingForLogin: null,
  agents: [],
  installable: [],
  lastSeen: null,
  localNetwork: '',
};
const strip = () => h(ComposerStrips, { threadId: null, agent: null });

beforeEach(() => {
  pick = { id: BOX.id, name: 'LAPTOP', path: '/home/me/mopilot' };
  machines = [];
});

test('the new chat says its picked machine’s Host is not running and offers Start Host', async () => {
  machines = [STOPPED];
  const started: string[] = [];
  installNative(fakeNative({ host: { startHost: async (id: string) => void started.push(id) } }));
  const r = await render(strip());
  assert.equal(r.host.querySelector('.fa-title')?.textContent, 'LAPTOP · Offline · Its Host isn’t running');
  const button = one(r.host, 'button') as HTMLButtonElement;
  assert.equal(button.textContent, 'Start Host');
  await act(async () => button.click());
  assert.deepEqual(started, [BOX.id]);
  await r.unmount();
});

test('the new chat shows no strip while its machine answers, on this Mac, or for a pick the registry no longer lists', async () => {
  machines = [BOX];
  const r = await render(strip());
  assert.equal(r.host.textContent, '', 'online: nothing');
  pick = null;
  machines = [STOPPED];
  await r.rerender(strip());
  assert.equal(r.host.textContent, '', 'this Mac: nothing');
  pick = { id: 'ssh:gone', name: 'gone', path: '' };
  await r.rerender(strip());
  assert.equal(r.host.textContent, '', 'an unlisted machine: nothing');
  await r.unmount();
});

test('an offline machine that is not stopped offers Check again, the same line a started chat shows', async () => {
  machines = [{ ...STOPPED, hostStopped: undefined, note: '' }];
  let asked = 0;
  installNative(fakeNative({ host: { check: async () => void asked++ } }));
  const r = await render(strip());
  assert.equal(r.host.querySelector('.fa-title')?.textContent, 'LAPTOP · Offline');
  await act(async () => (one(r.host, 'button') as HTMLButtonElement).click());
  assert.equal(asked, 1);
  await r.unmount();
});

test('a stopped Host that only its administrator can start offers Check again, not Start Host', async () => {
  machines = [{ ...STOPPED, platform: 'darwin', startsAtBoot: 'yes' }];
  const r = await render(strip());
  assert.equal((one(r.host, 'button') as HTMLButtonElement).textContent, 'Check again');
  await r.unmount();
});
