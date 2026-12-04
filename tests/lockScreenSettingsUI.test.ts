// Settings → Connections → Phone, Lock Screen triage (#6151, flag phone.lockScreenTriage): each live phone's two switches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, responses, resetCtl, render, click, text, calls, ctl } from './support/settings-harness.ts';
await setup();
const { createElement: h } = await import('react');
const { MobileRemote } = await import('../src/components/pages/settings/MobileRemote.tsx');
await import('../src/lib/native/remoteSettings.ts');

const base = { visible: true, signedIn: true, enabled: true, running: true, locked: false, pairing: null, devices: [] as any[] };

test('with Lock Screen triage on, each live phone has its details switch (off) and its Allow switch (on)', async () => {
  resetCtl();
  const phone = {
    id: 'a',
    pairId: 'pa',
    name: 'Phone A',
    lastSeenAt: null,
    online: true,
    connection: 'connected',
    mirrors: false,
  };
  responses['remoteSettings.state'] = () => ({
    ...base,
    devices: [
      { ...phone, retired: false },
      { ...phone, id: 'c', pairId: 'pc', name: 'Old phone', retired: true },
    ],
  });
  responses['remoteSettings.cancel'] = true;
  responses['remoteSettings.setLockScreen'] = true;
  const off = await render(h(MobileRemote));
  assert.doesNotMatch(text(off.host), /Notification details/, 'nothing while the flag is off');
  await off.unmount();
  ctl.flags['phone.lockScreenTriage'] = true;
  const v = await render(h(MobileRemote));
  assert.match(text(v.host), /Notification details on this phone/);
  assert.equal(text(v.host).match(/Phone A/g)?.length, 1, 'the phone is named once');
  assert.match(text(v.host), /Apple sees only “A chat needs you”/);
  assert.equal(v.host.querySelector('[aria-label="Allow from Lock Screen for Old phone"]'), null);
  const allow = v.host.querySelector('[role=switch][aria-label="Allow from Lock Screen for Phone A"]')!;
  assert.equal(allow.getAttribute('aria-checked'), 'false', 'off until the person turns it on');
  assert.match(text(v.host), /Safe commands and ordinary edits only/);
  await click(v.host.querySelector('[role=switch][aria-label="Notification details on this phone for Phone A"]')!);
  assert.deepEqual(
    calls.find((c) => c[0] === 'remoteSettings.setLockScreen'),
    ['remoteSettings.setLockScreen', 'a', 'pa', 'pushDetails', true],
  );
  responses['remoteSettings.setLockScreen'] = false;
  await click(allow);
  assert.match(text(v.host), /connection changed/);
  await v.unmount();
  ctl.flags['phone.lockScreenTriage'] = false;
});
