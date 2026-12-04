// A machine chat's own modes, as its Host's lane says them, decide whether the composer draws the ACP permission menu or the locked chip.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mockTsx, mount } from './support/composer-kit.ts';
import { fakeNative } from './support/ports/native.ts';
import { installNative } from '../src/lib/native.ts';

mock.module('../src/components/momo/useMomoChat.ts', { namedExports: { useMomoChat: () => null } });
let hostAllowed = false;
let hostAnswered = true;
mock.module('../src/lib/host.ts', {
  namedExports: { useHostAccess: () => hostAllowed, useHostAnswered: () => hostAnswered, hostAllowedNow: () => hostAllowed },
});
let liveMachines: unknown[] = [];
let machinesResolved = true;
let registryUnreadable = false;
let agentChoice: unknown = null;
mock.module('../src/session/useHostAgentChoice.ts', { namedExports: { useHostAgentChoice: () => agentChoice } });
mock.module('../src/lib/hostMachines.ts', {
  namedExports: {
    useHostMachines: () => ({ machines: liveMachines, resolved: machinesResolved, registryUnreadable }),
    readMachineAgents: async () => [],
    readMachineRow: async () => undefined,
  },
});
mock.module('../src/lib/hostSignin.ts', {
  namedExports: {
    useHostSignins: () => new Map(),
    RUNNING: new Set(),
    wantsCode: () => false,
    signinKey: (h: string, a: string) => `${h}\n${a}`,
    startSignin: async () => undefined,
    cancelSignin: async () => undefined,
    sendSigninCode: async () => true,
  },
});
const { createElement: el } = await import('react');
mockTsx(new URL('../src/components/composer/ComposerMenus.tsx', import.meta.url), {
  ModePicker: () => el('i', { className: 'mode-picker' }),
  PermissionPicker: () => el('i', { className: 'permission-picker' }),
});

mockTsx(new URL('../src/components/composer/HostPermissionPicker.tsx', import.meta.url), {
  HostPermissionPicker: ({ family }: { family: string }) => el('i', { className: 'host-permission-picker', 'data-family': family }),
});
mockTsx(new URL('../src/components/composer/HostAcpPermissionPicker.tsx', import.meta.url), {
  HostAcpPermissionPicker: () => el('i', { className: 'host-acp-permission-picker' }),
});

let ownerHost: string | null = null;
let remoteChatIds = ['t1'];
installNative(
  fakeNative({
    host: {
      owner: async () => (ownerHost ? { hostId: ownerHost } : null),
      remoteChats: async () => (ownerHost ? remoteChatIds.map((chatId) => ({ chatId, hostId: ownerHost })) : []),
    },
  }),
);
const { resetHostChats } = await import('../src/lib/hostChats.ts');

const { act, createElement } = await import('react');
const { ComposerModeChips } = await import('../src/components/composer/ComposerModeChips.tsx');

test('a machine ACP agent with no permission anchors gets the menu once its chat’s lane says its modes; settings that are not modes keep the chip', async () => {
  const { useSessions } = await import('../src/store/session/useSession.ts');
  const { EMPTY_SESSION } = await import('../src/store/session/sessionState.ts');
  hostAllowed = true;
  resetHostChats();
  ownerHost = 'ssh:me@box';
  liveMachines = [
    { id: 'ssh:me@box', name: 'box', status: 'online', note: '', agents: [{ id: 'kimi', label: 'Kimi Code', state: 'ready', reason: '' }] },
  ];
  const props = {
    threadId: 't1',
    harness: null,
    basic: 'kimi',
    goalMode: false,
    planMode: false,
    onClearGoal: () => {},
    onClearPlan: () => {},
  };
  const option = (category: string) => ({
    id: category,
    category,
    type: 'select',
    currentValue: 'a',
    options: [{ value: 'a', name: 'a' }],
  });
  for (const [category, menu] of [
    ['mode', 1],
    ['model', 0],
  ] as const) {
    await act(async () =>
      useSessions.setState({
        sessions: { t1: { ...EMPTY_SESSION, hostAcp: { modes: null, configOptions: [option(category)] } } as any },
        loaded: { t1: true },
      }),
    );
    const m = await mount(createElement(ComposerModeChips, props));
    try {
      assert.equal(m.host.querySelectorAll('.host-acp-permission-picker').length, menu, category);
      assert.equal(m.host.querySelectorAll('.host-mode-chip').length, 1 - menu, category);
    } finally {
      await m.unmount();
    }
  }
  await act(async () => useSessions.setState({ sessions: {}, loaded: {} }));
});
