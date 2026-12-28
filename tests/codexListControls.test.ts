// Codex's hooks and plugin marketplaces: a hook source opens and closes its hooks; Upgrade and Remove do what they say.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mount, click, flush, byText, popoverStubs, iconStubs } from './support/harness-ui-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const { createElement: h } = await import('react');
const requests: [string, unknown][] = [];
const toasts: unknown[][] = [];
let upgradedRoots: string[] = [];
stubStore({ toast: (...a: unknown[]) => void toasts.push(a) });
mock.module('../src/harness/adapters/codex.ts', {
  namedExports: {
    onCodexNotification: () => () => {},
    codexRequest: async (method: string, params: unknown) => {
      requests.push([method, params]);
      if (method === 'hooks/list')
        return {
          data: [
            {
              hooks: [
                {
                  key: 'a',
                  pluginId: null,
                  eventName: 'preToolUse',
                  handlerType: 'command',
                  command: 'lint',
                  enabled: true,
                  trustStatus: 'trusted',
                },
              ],
            },
          ],
        };
      if (method === 'marketplace/upgrade') return { upgradedRoots, errors: [] };
      return {};
    },
  },
});
installNativeStub({});
mock.module('../src/store/projects.ts', { namedExports: { currentCwdForNewChat: () => '/work' } });
mock.module('../src/session/open.ts', { namedExports: { openLink: () => {}, openFile: () => {}, openPaneTab: () => {} } });
mock.module('../src/components/pages/Settings.tsx', {
  namedExports: {
    Group: (p: any) => h('section', null, p.children),
    Row: (p: any) => h(p.onClick ? 'button' : 'div', { onClick: p.onClick }, p.title, p.desc, p.children),
    Toggle: () => null,
    groupBy: <T>(all: T[], key: (t: T) => string) => {
      const out: Record<string, T[]> = {};
      for (const a of all) (out[key(a)] ??= []).push(a);
      return out;
    },
  },
});
mock.module('../src/components/ui/Popover.tsx', { namedExports: popoverStubs });
mock.module('../src/components/ui/icons.tsx', {
  namedExports: { ...iconStubs(), Spinner: () => h('span'), Workflow: () => h('span') },
});
mock.module('../src/components/harness/codex/Plugins.tsx', {
  namedExports: {
    usePlugins: (pick: (s: unknown) => unknown) => pick({ plugins: [] }),
    ensurePlugins: () => {},
    loadPlugins: async () => {},
    PluginLogo: () => h('span'),
    nameOf: (p: { name: string }) => p.name,
    BUNDLED: new Set(),
    openPlugin: () => {},
    toggleInstalled: async () => {},
  },
});

const { Hooks } = await import('../src/components/harness/codex/settingsControls.tsx');
const { MarketplaceItem } = await import('../src/components/harness/codex/pluginSettings/rows.tsx');

test('a hook source opens its hooks and closes them again', async () => {
  const v = await mount(h(Hooks));
  await flush();
  const source = () => byText(v.host, 'button', /Config\.toml/)!;
  assert.doesNotMatch(v.host.textContent!, /preToolUse/);
  await click(source());
  assert.match(v.host.textContent!, /preToolUse.*lint.*trusted/);
  await click(source());
  assert.doesNotMatch(v.host.textContent!, /preToolUse/);
  await v.unmount();
});

test('a git marketplace can be upgraded whichever way its path is separated', async () => {
  for (const path of ['/home/.codex/.tmp/marketplaces/team', 'C:\\Users\\a\\.codex\\.tmp\\marketplaces\\team']) {
    const v = await mount(h(MarketplaceItem, { m: { name: 'team', path, plugins: [] } as never, onChange: () => {} }));
    assert.equal((byText(v.host, 'button', 'Upgrade') as HTMLButtonElement).disabled, false, path);
    await v.unmount();
  }
});

test('a git marketplace upgrades and says what happened; Remove asks first', async () => {
  const m = { name: 'team', path: '/home/.codex/.tmp/marketplaces/team', plugins: [] } as never;
  let changed = 0;
  const v = await mount(h(MarketplaceItem, { m, onChange: () => void changed++ }));
  for (const [roots, said] of [
    [[], 'team is up to date'],
    [['/r'], 'Upgraded team'],
  ] as const) {
    upgradedRoots = [...roots];
    await click(byText(v.host, 'button', 'Upgrade'));
    await flush();
    assert.deepEqual(toasts.at(-1), [said]);
  }
  const remove = v.host.querySelector('[aria-label="Remove marketplace"]') as HTMLElement;
  let yes = false;
  window.confirm = () => yes;
  requests.length = 0;
  await click(remove);
  await flush();
  assert.deepEqual(requests, []);
  yes = true;
  await click(remove);
  await flush();
  assert.deepEqual(requests, [['marketplace/remove', { marketplaceName: 'team' }]]);
  assert.equal(changed, 3);
  await v.unmount();
});
