// A machine that lacks Antigravity (agy) offers its one-click Install in the machine picker when the chat wants agy, as for any agent the Host installs itself (6024); one it cannot install has none, and an agent the chat does not want is left to Settings' Install an agent, even one the person runs on This Mac.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { $, $$, click, mockTsx, mount } from './support/composer-kit.ts';
import { mockSource } from './support/stubs.ts';
import { fakeNative } from './support/ports/native.ts';
import { installNative } from '../src/lib/native.ts';

const MODEL = { id: 'remote', name: 'Remote model', default: true, efforts: ['low', 'high'], defaultEffort: 'low' };
const pick = { id: 'box', name: 'Box', path: '/remote' };
let state: any = { newChatHost: pick, chatConfig: {} };
let machines: any[] = [];
let basic: string | null = 'host-claude';
let want = 'claude';
mockSource('src/store/core.ts', {
  toast: () => undefined,
  useStore: (sel: any) => sel(state),
  set: () => undefined,
});
mockSource('src/store/chats.ts', { chatBasicHarness: () => basic });
mockSource('src/store/projects.ts', { setChatConfig: () => undefined });
mockSource('src/store/panes.ts', { navigate: () => undefined });
const mark = (text = '') => ({
  type: 'span',
  props: { className: 'mark', children: text },
  key: null,
  ref: null,
  $$typeof: Symbol.for('react.transitional.element'),
});
mockTsx(new URL('../src/components/harnessPicker/badges.tsx', import.meta.url), {
  HarnessIcon: () => mark(),
  BasicHarnessIcon: () => mark(),
});
mockSource('src/store/session/useSession.ts', { useSessionField: () => null, setSession: async () => undefined });
mockSource('src/store/machineChatSwitch.ts', {
  agentOfKind: () => null,
  switchMachineChat: async () => null,
  dropMachineSwitch: async () => undefined,
});
mockSource('src/lib/hostMachines.ts', { useHostMachines: () => ({ machines }) });
mockSource('src/session/useHostAgentChoice.ts', {
  useHostAgentChoice: () => ({ pick, want, choice: { harness: want } }),
});
const fake = fakeNative({
  host: {
    access: async () => true,
    installAgent: async (id: string, harness: string) => ({ hostId: id, harness, state: 'queued', line: '', error: null, version: null }),
  },
});
installNative(fake);
const { createElement: h } = await import('react');
const { HostModelPicker } = await import('../src/components/composer/HostModelPicker.tsx');

const rowOf = (label: string) => $$('.hp-row').find((r) => r.textContent?.includes(label))!;
const withShell = (child: any) => h('div', { 'data-composer-chat': 'a', 'data-composer-main': 'true' }, child);
const AGY = { id: 'antigravity', label: 'Antigravity', state: 'admitted' };
const setMachines = (installable: string[], basicHarnesses: object[] = [AGY]) => {
  state = { newChatHost: pick, chatConfig: {}, basicHarnesses };
  machines = [
    {
      id: 'box',
      name: 'Box',
      installable,
      agents: [
        { id: 'claude', label: 'Claude Code', state: 'ready', models: [MODEL] },
        { id: 'antigravity', label: 'Antigravity', state: 'missing', reason: 'Not installed on Box' },
      ],
    },
  ];
};

test('a missing Antigravity the chat wants and the machine installs has Install on its row, and the click asks the Host to install it; one it cannot install has none', async () => {
  // a new chat wants it by its draft, a started chat by being on it
  want = 'antigravity';
  basic = 'antigravity';
  for (const threadId of [null, 'c']) {
    setMachines(['antigravity']);
    const m = await mount(withShell(h(HostModelPicker, { threadId, hostId: 'box' })));
    try {
      // a chat on an agent the machine lacks has no model: its picker opens on the harness list itself
      await click($('button[aria-label="Select model"]'));
      assert.equal($('button[aria-label="Select harness and model"]'), null);
      const install = $$('.hp-mini', rowOf('Antigravity')).find((b) => b.getAttribute('aria-label') === 'Install on Box');
      assert.ok(install, `Install on Box for threadId=${threadId}`);
      await click(install);
      assert.deepEqual(fake.callsTo('host.installAgent').pop(), ['box', 'antigravity']);
    } finally {
      await m.unmount();
    }
  }
  setMachines([]);
  const m = await mount(withShell(h(HostModelPicker, { threadId: 'c', hostId: 'box' })));
  try {
    await click($('button[aria-label="Select model"]'));
    assert.ok(rowOf('Antigravity'), 'the wanted agent keeps its row');
    assert.equal($$('.hp-mini', rowOf('Antigravity')).length, 0);
  } finally {
    await m.unmount();
  }
});

test('an agent the Host could install but the chat does not want is not listed in the menu, even one the person runs on This Mac', async () => {
  want = 'claude';
  basic = 'host-claude';
  setMachines(['antigravity', 'cline']);
  machines[0].agents.push({ id: 'cline', label: 'Cline', state: 'missing', reason: 'Not installed on Box' });
  const m = await mount(withShell(h(HostModelPicker, { threadId: 'c', hostId: 'box' })));
  try {
    await click($('button[aria-label="Select model"]'));
    await click($('button[aria-label="Select harness and model"]'));
    assert.deepEqual(
      $$('.hp-row').map((r) => ['Claude Code', 'Antigravity', 'Cline'].find((l) => r.textContent?.includes(l))),
      ['Claude Code'],
    );
  } finally {
    await m.unmount();
  }
});
