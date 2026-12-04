// Which chats ask before MoPilot adds plugins to Codex (CodexConsentNotice): one whose next message goes to Codex,
// counting a switch picked for it. Data is made up.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, fakeStore, mockTsx, mount } from './support/composer-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const store = fakeStore<any>({ segments: {} });
let session: any = { pendingSwitch: null };
stubStore({ useStore: store.useStore, toastFailure: () => () => undefined });
mock.module('../src/store/session/useSession.ts', {
  namedExports: {
    flushSessionPatches: () => {},
    useSession: () => session,
    useSessionField: (_id: unknown, pick: any) => pick(session),
  },
});
let location: { machine: unknown; pending: boolean } = { machine: null, pending: false };
mock.module('../src/lib/chatMachine.ts', { namedExports: { useChatMachine: () => location } });
mockTsx(new URL('../src/components/ui/icons.tsx', import.meta.url), { Blocks: () => null });
mockTsx(new URL('../src/components/plugins/pluginView.tsx', import.meta.url), { pluginTitle: (s: { name: string }) => s.name });
installNativeStub({
  plugins: {
    codexConsent: async () => ({ decision: null, plugins: [{ name: 'mopilot' }], servers: false, file: '~/.codex/config.toml' }),
    onChanged: () => () => undefined,
  },
});
const { createElement: h, act } = await import('react');
const { CodexConsentNotice } = await import('../src/components/harness/codex/PluginConsent.tsx');

const seg = (harness: string) => [{ harness, nativeId: 'n', start: 0 }];
async function asks(harness: string, pending: string | null) {
  store.setState({ segments: { c: seg(harness) } });
  session = { pendingSwitch: pending ? { harness: pending, model: '' } : null };
  const view = await mount(h(CodexConsentNotice, { threadId: 'c' }));
  await act(async () => new Promise((r) => setImmediate(r)));
  const shown = !!$('.codex-consent');
  await view.unmount();
  return shown;
}

test('a Codex chat asks, and so does a chat switching to Codex; the others do not', async () => {
  assert.equal(await asks('codex', null), true);
  assert.equal(await asks('claude', null), false);
  assert.equal(await asks('claude', 'codex'), true);
  assert.equal(await asks('codex', 'claude'), false);
  assert.equal(await asks('codex', 'acp:opencode'), false);
});

test("a Codex chat on a machine, or one whose machine isn't known yet, is not asked about this Mac", async () => {
  for (const at of [
    { machine: { id: 'm' }, pending: false },
    { machine: null, pending: true },
  ]) {
    location = at;
    assert.equal(await asks('codex', null), false);
  }
  location = { machine: null, pending: false };
});
