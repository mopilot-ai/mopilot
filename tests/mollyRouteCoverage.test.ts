// The Bots route before it has data: off, still opening, and not ready yet.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render } from './support/shell-chrome-kit.ts';
import { stubBotLeaves } from './support/botLeaves.ts';

let enabled = true;
let snapshot: any = { state: null, loading: false };
stubBotLeaves(mock);
mock.module('../src/components/thread/ThreadView.tsx', { namedExports: { ThreadView: () => null } });
mock.module('../src/components/bots/useMolly.ts', {
  namedExports: {
    useMollyEnabled: () => enabled,
    refreshMolly: async () => undefined,
    useMollyState: () => snapshot,
    selectedBot: () => null,
    mollyCall: async (f: any) => f(),
  },
});

const { BotsRoute } = await import('../src/components/bots/BotsRoute.tsx');

test('the page is absent while off or on another route, and says which wait it is in', async () => {
  const off = await render(h(BotsRoute, { route: { name: 'bots' } }));
  enabled = false;
  await off.rerender(h(BotsRoute, { route: { name: 'bots' } }));
  assert.equal(off.host.textContent, '');
  enabled = true;
  await off.rerender(h(BotsRoute, { route: { name: 'home' } }));
  assert.equal(off.host.textContent, '');
  snapshot = { state: null, loading: true };
  await off.rerender(h(BotsRoute, { route: { name: 'bots' } }));
  assert.match(off.host.textContent ?? '', /Opening your bots/);
  snapshot = { state: null, loading: false };
  await off.rerender(h(BotsRoute, { route: { name: 'bots' } }));
  assert.match(off.host.textContent ?? '', /not ready yet/);
  await off.unmount();
});
