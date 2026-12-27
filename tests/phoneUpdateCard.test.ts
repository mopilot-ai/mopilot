// The phone's update notice above a chat's composer (mobile/src/components/UpdateCard.tsx): it asks the Mac or the machine's Host what it is, says one sentence, and offers the App Store when the phone is the old one; behind its build flag.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { createNodePrimitives } from '../shared/remote/nodePrimitives.mjs';

const cardPath = '../mobile/src/components/UpdateCard';
const { UpdateCard } = await import(cardPath);
const { APP_STORE_URL } = await import('../mobile/src/pairingCode' as string);
const { capabilities } = await import('../mobile/src/remote/client' as string);
const { createDirectHosts } = await import('../mobile/src/remote/directHosts' as string);
const g = globalThis as any;

const was = process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD;
beforeEach(() => {
  process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD = '1';
  g.__openedUrls = [];
  g.__linkFails = false;
});
after(() => {
  if (was === undefined) delete process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD;
  else process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD = was;
});

const floors = {
  phoneMac: { phone: '0.0.0', mac: '9.0.0' },
  phoneHost: { phone: '0.0.0', host: '9.0.0' },
  macHost: { mac: '0.0.0', host: '0.0.0' },
};
async function mount(props: object) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(UpdateCard, props)));
  await flush();
  return {
    host,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const mac = (hello: object) => Object.assign(async () => hello, {});

test('a Mac that asks for a newer phone: the sentence and the App Store', async () => {
  const view = await mount({ request: mac({ app: '1.0.0', floors: { phone: '999.0.0' } }), via: null });
  assert.match(view.host.textContent!, /Update MoPilot on this phone\./);
  await click('Update MoPilot');
  g.__linkFails = true;
  await click('Update MoPilot');
  assert.deepEqual(g.__openedUrls, [APP_STORE_URL, APP_STORE_URL]);
  await view.unmount();
});

test('an old Mac or an old machine is named, with no button', async () => {
  const old = await mount({ request: mac({ app: '1.0.0' }), via: null, floors });
  assert.match(old.host.textContent!, /Update MoPilot on your computer\./);
  assert.doesNotMatch(old.host.textContent!, /Update MoPilot$/);
  await old.unmount();
  const direct = { compat: async () => ({ name: 'mini', version: '1.0.0', floors: undefined }) };
  const machine = await mount({ request: mac({}), via: { direct, machineId: 'm1' }, floors });
  assert.match(machine.host.textContent!, /Update MoPilot on mini\./);
  await machine.unmount();
});

test('nothing is said when served, when the computer cannot be asked, or with the flag off', async () => {
  const quiet = async (props: object) => {
    const view = await mount(props);
    assert.equal(view.host.textContent, '');
    await view.unmount();
  };
  await quiet({ request: mac({ app: '1.0.0' }), via: null });
  await quiet({ request: mac({}), via: { direct: { compat: async () => Promise.reject(new Error('away')) }, machineId: 'm1' }, floors });
  await quiet({ request: async () => Promise.reject(new Error('offline')), via: null, floors });
  delete process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD;
  await quiet({ request: () => assert.fail('asked'), via: null, floors });
});

test('the machine’s own word: its Host’s app version and floors, under the name it was set up with', async () => {
  const direct = createDirectHosts({
    prim: createNodePrimitives(),
    vault: { getHosts: async () => ({}) },
    relayUrl: 'wss://r/v1/ws',
    auth: { relayToken: async () => 'tok', relayExpiresAt: () => 0 },
    open: () => ({}),
    request: async () => ({}),
    deviceName: () => 'Phone',
  });
  direct.phones.session = (async () => Promise.reject(new Error('away'))) as never;
  await assert.rejects(direct.compat('m1'), /away/);
  direct.phones.session = (async () => ({ status: async () => ({ appVersion: '0.6.0', floors: { phone: '2.0.0' } }) })) as never;
  direct.phones.records = () => [{ machineId: 'm1', name: 'mini' }] as never;
  assert.deepEqual(await direct.compat('m1'), { name: 'mini', version: '0.6.0', floors: { phone: '2.0.0' } });
  assert.deepEqual((await direct.compat('m2'))?.name, 'that machine');
});

test('the phone keeps the Mac’s version and floors from its hello', async () => {
  const said = await capabilities(async () => ({ app: '0.9.0', floors: { phone: '2.0.0' } }));
  assert.deepEqual([said.app, said.floors], ['0.9.0', { phone: '2.0.0' }]);
  const old = await capabilities(async () => ({}));
  assert.equal('app' in old || 'floors' in old, false);
});
