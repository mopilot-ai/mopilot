// The models a basic harness's server lists (src/session/harness/providerModels.ts): asked once per harness whose quirks have such a
// server, again when forced, and a window shown as K or M tokens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { fakeStore, render, until } from './support/pages-kit.ts';
import { mockSource } from './support/stubs.ts';
import { useFakeNative } from './support/ports/native.ts';

const store = fakeStore<any>({ basicHarnesses: [] });
mockSource('src/store/core.ts', { useStore: store.useStore });
const ctl = { models: [] as any[], calls: [] as unknown[][], fail: null as string | null };
const providers = {
  catalog: async (id: string) => (ctl.calls.push(['catalog', id]), ctl.fail === 'catalog' ? Promise.reject(new Error('down')) : ctl.models),
};
const { useProviderModels, loadProviderModels, contextText } = await import('../src/session/harness/providerModels.ts');

function Probe({ id }: { id: string | null }) {
  const m = useProviderModels(id);
  return h('i', { 'data-n': [...m.values()].map((x) => `${x.id}:${x.free}`).join(',') });
}

test('the models by id come from the harness’s server once, only for a harness whose quirks have one, and again when forced', async (t) => {
  useFakeNative(t, { providers });
  ctl.calls = [];
  ctl.fail = null;
  ctl.models = [{ id: 'opencode/big-pickle', free: true, context: 200000 }];
  store.setState({ basicHarnesses: [{ id: 'oc2', providerConnect: true }, { id: 'kimi' }] });
  const none = await render(h(Probe, { id: 'kimi' }));
  const empty = await render(h(Probe, { id: null }));
  assert.equal(ctl.calls.filter((c) => c[0] === 'catalog').length, 0);
  const v = await render(h(Probe, { id: 'oc2' }));
  await until('the list', () => v.host.querySelector('i')!.getAttribute('data-n') === 'opencode/big-pickle:true');
  await loadProviderModels('oc2');
  assert.equal(ctl.calls.filter((c) => c[0] === 'catalog').length, 1, 'a fresh list is not asked again');
  ctl.models = [{ id: 'opencode/big-pickle', free: false }];
  await act(async () => loadProviderModels('oc2', true));
  assert.equal(v.host.querySelector('i')!.getAttribute('data-n'), 'opencode/big-pickle:false');
  // two asks while one is out share it
  await act(async () => void (await Promise.all([loadProviderModels('oc2', true), loadProviderModels('oc2', true)])));
  assert.equal(ctl.calls.filter((c) => c[0] === 'catalog').length, 3);
  // a server that fails leaves the last list
  ctl.fail = 'catalog';
  await act(async () => loadProviderModels('oc2', true));
  assert.equal(v.host.querySelector('i')!.getAttribute('data-n'), 'opencode/big-pickle:false');
  ctl.fail = null;
  await Promise.all([none.unmount(), empty.unmount(), v.unmount()]);
});

test('a window reads as K or M tokens', () => {
  assert.equal(contextText(null), null);
  assert.equal(contextText(0), null);
  assert.equal(contextText(200000), '200K context');
  assert.equal(contextText(1048576), '1M context');
  assert.equal(contextText(1500000), '1.5M context');
});
