// A chat on a machine shows the same Full-access warning as This Mac's, driven by the mode picked for that machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, mount } from './support/composer-kit.ts';
import { mockSource } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';
// the window saves its new chat's machine pick
installNativeStub({ state: { write: async () => {} } });
let told: any = null;
let acp: any = null;
let switching: any = null;
let carried: any = null;
let machine: any = { id: 'box', name: 'Box', away: false };
mockSource('src/session/open.ts', { openFile: () => {}, openMessagePath: () => {}, openLink: () => {} });
const realSession = await import('../src/store/session/useSession.ts');
mockSource('src/store/session/useSession.ts', {
  ...realSession,
  useSessionField: (_: any, f: any) => f({ permission: told, acp, pendingSwitch: null, switching }),
});
mockSource('src/session/pendingPermission.ts', { usePendingPermission: () => carried });
mockSource('src/lib/chatMachine.ts', { useChatMachine: () => ({ machine, pending: false }) });
const { createElement: h } = await import('react');
const { set } = await import('../src/store/core.ts');
const { FullAccessBanner } = await import('../src/components/composer/ComposerBars.tsx');
const HostFullAccessBanner = (p: { threadId: string | null; basic: string | null }) => h(FullAccessBanner, { harness: null, ...p });
const { useHostPermission } = await import('../src/components/composer/useHostPermission.ts');
function reset() {
  set((s: any) => ({ chatConfig: {}, newChatHost: null, prefs: { ...s.prefs, permission: 'default', hideFullAccessBanner: false } }));
  told = null;
  machine = { id: 'box', name: 'Box', away: false };
}
const pick = (value: string, harness = 'claude') => ({ hostPermission: { hostId: 'box', harness, value } }) as any;

test('a machine chat picked to Full access shows the banner with Learn more', async () => {
  reset();
  set({ chatConfig: { c: pick('full-access') } });
  const m = await mount(h(HostFullAccessBanner, { threadId: 'c', basic: 'host-claude' }));
  try {
    assert.ok($('.fa-banner'));
    assert.match(m.host.textContent!, /Full access is on/);
    assert.match(m.host.textContent!, /Learn more/);
  } finally {
    await m.unmount();
  }
});

test('the banner follows what the Host reported when nothing was picked, and hides for other modes', async () => {
  reset();
  told = 'full-access';
  const m = await mount(h(HostFullAccessBanner, { threadId: 'c', basic: 'host-codex' }));
  try {
    assert.ok($('.fa-banner'));
    told = null;
    await m.render(h(HostFullAccessBanner, { threadId: 'c', basic: 'host-codex' }));
    assert.equal($('.fa-banner'), null, 'the Host default is not Full access');
    set({ chatConfig: { c: pick('full-access', 'claude') } });
    await m.render(h(HostFullAccessBanner, { threadId: 'c', basic: 'host-codex' }));
    assert.equal($('.fa-banner'), null, 'a pick for another agent does not count');
  } finally {
    await m.unmount();
  }
});

test('no banner without a machine or a Host agent, and a new chat reads its draft pick', async () => {
  reset();
  set({ chatConfig: { c: pick('full-access') } });
  machine = null;
  const m = await mount(h(HostFullAccessBanner, { threadId: 'c', basic: 'host-claude' }));
  try {
    assert.equal($('.fa-banner'), null);
    machine = { id: 'box', name: 'Box', away: false };
    await m.render(h(HostFullAccessBanner, { threadId: 'c', basic: null }));
    assert.equal($('.fa-banner'), null);
    await m.render(h(HostFullAccessBanner, { threadId: null, basic: 'host-claude' }));
    assert.equal($('.fa-banner'), null);
    await m.render(h(HostFullAccessBanner, { threadId: 'c', basic: 'acp:other' }));
    assert.equal($('.fa-banner'), null);
  } finally {
    await m.unmount();
  }
  const seen: any[] = [];
  function Probe({ id, host }: { id: string | null; host: string }) {
    seen.push(useHostPermission(id, 'claude', host));
    return null;
  }
  set({ newChatHost: { id: 'box', permission: { hostId: 'box', harness: 'claude', value: 'read-only' } } } as any);
  const p = await mount(h(Probe, { id: null, host: 'box' }));
  try {
    await p.render(h(Probe, { id: null, host: 'other' }));
    assert.deepEqual([seen[0], seen[seen.length - 1]], ['read-only', 'default']);
  } finally {
    await p.unmount();
  }
});

test("a basic harness's chat here warns in its own name while its mode is the one mapped onto Full access", async () => {
  reset();
  machine = null;
  const modes = (current: string) => ({
    modes: {
      currentModeId: current,
      availableModes: [
        { id: 'build', name: 'build' },
        { id: 'mopilot-full', name: 'mopilot-full' },
      ],
    },
    anchors: { 'mopilot-full': 'full', build: 'ask' },
  });
  acp = modes('mopilot-full');
  const m = await mount(h(HostFullAccessBanner, { threadId: 'c', basic: 'opencode' }));
  try {
    assert.ok($('.fa-banner'));
    assert.match(m.host.textContent!, /^Full access is onopencode can edit any file/);
    assert.match(m.host.textContent!, /Learn more about elevated risks/);
    acp = modes('build');
    await m.render(h(HostFullAccessBanner, { threadId: 'c', basic: 'opencode' }));
    assert.equal($('.fa-banner'), null);
    // an agent the catalog does not know: the same warning, with no docs to link
    acp = { ...modes('mopilot-full') };
    await m.render(h(HostFullAccessBanner, { threadId: 'c', basic: 'my-agent' }));
    assert.ok($('.fa-banner'));
    assert.doesNotMatch(m.host.textContent!, /Learn more/);
  } finally {
    acp = null;
    await m.unmount();
  }
});

test('while a switch settles the banner speaks for the destination, never for the harness being left', async () => {
  reset();
  machine = null;
  const full = {
    modes: { currentModeId: 'mopilot-full', availableModes: [{ id: 'mopilot-full', name: 'mopilot-full' }] },
    anchors: { 'mopilot-full': 'full' },
  };
  // the held state is another session's (the harness being left): it says nothing about this one
  acp = { ...full, key: 'acp:kimi:old' };
  const m = await mount(h(HostFullAccessBanner, { threadId: 'c', basic: 'opencode' }));
  try {
    assert.equal($('.fa-banner'), null);
    acp = { ...full, key: 'c' };
    await m.render(h(HostFullAccessBanner, { threadId: 'c', basic: 'opencode' }));
    assert.ok($('.fa-banner'), 'its own session in Full access');
    // a switch to it settling: the row it carries, not what the old session reports
    switching = { harness: 'acp:opencode' };
    carried = { row: 'default', note: null };
    await m.render(h(HostFullAccessBanner, { threadId: 'c', basic: 'opencode' }));
    assert.equal($('.fa-banner'), null);
    carried = { row: 'full-access', note: null };
    await m.render(h(HostFullAccessBanner, { threadId: 'c', basic: 'opencode' }));
    assert.ok($('.fa-banner'));
    carried = null;
    await m.render(h(HostFullAccessBanner, { threadId: 'c', basic: 'opencode' }));
    assert.equal($('.fa-banner'), null, 'no row carried: no warning');
    // a first-tier destination settling reads its saved choice, not the old session's report
    told = 'full-access';
    await m.render(h(FullAccessBanner, { threadId: 'c', harness: 'codex', basic: null }));
    assert.equal($('.fa-banner'), null);
    switching = null;
    await m.render(h(FullAccessBanner, { threadId: 'c', harness: 'codex', basic: null }));
    assert.ok($('.fa-banner'), 'with no switch, the session it runs on speaks');
  } finally {
    acp = null;
    switching = null;
    carried = null;
    await m.unmount();
  }
});

test('a machine chat follows its Host-reported agent and a continued first-tier chat reads its Host permission', async () => {
  reset();
  // started as ACP opencode, switched to Claude Code on the machine: shows Claude's Full access banner
  set({ chatConfig: { 'acp:opencode:1': { hostAgent: 'claude', ...pick('full-access', 'claude') } } } as any);
  const m = await mount(h(HostFullAccessBanner, { threadId: 'acp:opencode:1', basic: 'opencode' }));
  try {
    assert.ok($('.fa-banner'));
    assert.match(m.host.textContent!, /Claude Code/);
    // switched to ACP opencode: hides the first-tier banner even if an old Claude pick stays saved
    set({ chatConfig: { 'acp:host-claude:1': { hostAgent: 'acp:opencode', ...pick('full-access', 'claude') } } } as any);
    await m.render(h(HostFullAccessBanner, { threadId: 'acp:host-claude:1', basic: 'host-claude' }));
    assert.equal($('.fa-banner'), null);
    // switched from Claude Code to Codex: reads Codex's pick, not Claude's
    set({ chatConfig: { 'acp:host-claude:1': { hostAgent: 'codex', ...pick('full-access', 'claude') } } } as any);
    await m.render(h(HostFullAccessBanner, { threadId: 'acp:host-claude:1', basic: 'host-claude' }));
    assert.equal($('.fa-banner'), null);
    set({ chatConfig: { 'acp:host-claude:1': { hostAgent: 'codex', ...pick('full-access', 'codex') } } } as any);
    await m.render(h(HostFullAccessBanner, { threadId: 'acp:host-claude:1', basic: 'host-claude' }));
    assert.ok($('.fa-banner'));
    assert.match(m.host.textContent!, /Codex/);
    // continued local first-tier chat on a machine reads useHostPermission, not local prefs
    set((s: any) => ({
      prefs: { ...s.prefs, permission: 'full-access' },
      chatConfig: { 'claude:1': { hostAgent: 'claude', ...pick('default', 'claude') } },
    }));
    await m.render(h(FullAccessBanner, { threadId: 'claude:1', harness: 'claude', basic: null }));
    assert.equal($('.fa-banner'), null, 'machine pick overrides local full-access pref');
    set({ chatConfig: { 'claude:1': { hostAgent: 'claude', ...pick('full-access', 'claude') } } } as any);
    await m.render(h(FullAccessBanner, { threadId: 'claude:1', harness: 'claude', basic: null }));
    assert.ok($('.fa-banner'));
  } finally {
    await m.unmount();
  }
});
