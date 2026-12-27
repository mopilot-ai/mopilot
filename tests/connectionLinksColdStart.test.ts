// A connections link that started the app (ConnectionLinks.tsx): while main has not said whether Host exists, a tab or bad link applies at once, and an ssh or code link is held and applied when the answer comes. A file of its own: the window asks main once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, resetCtl, responses, calls, useStore, defaultState, act, flush } from './support/settings-harness.ts';

await setup();
await import('../src/lib/native/host.ts');
const { renderMachines } = await import('./support/addMachineView.ts');
const { offerConnectionLink, pendingConnectionLink } = await import('../src/lib/connectionLink.ts');
const { BAD_LINK } = await import('../src/components/pages/settings/ConnectionLinks.tsx');

test('before main answers on Host, an ssh or code link waits; it applies once the answer comes', async (t) => {
  resetCtl();
  useStore.setState({ ...defaultState(), route: { name: 'settings', section: 'connections' } }, true);
  let answer: (allowed: boolean) => void = () => undefined;
  Object.assign(responses, {
    'host.access': () => new Promise((r) => (answer = r)),
    'host.onAccess': () => () => undefined,
    'host.machines': () => Promise.resolve({ machines: [], resolved: true }),
    'host.onMachines': () => () => undefined,
    'host.onInstallStep': () => () => undefined,
    'host.onSignin': () => () => undefined,
    'host.onPrompt': () => () => undefined,
    'host.onBoot': () => () => undefined,
    'host.discover': () => Promise.resolve([]),
  });
  const view = await renderMachines();
  t.after(() => view.unmount());
  const offer = async (link: unknown) => {
    await act(async () => offerConnectionLink(link));
    await flush();
  };
  const went = () => calls.filter((c) => c[0] === 'navigate').map((c) => c[1]);
  calls.length = 0;
  await offer({ kind: 'tab', tab: 'other' });
  await offer({ kind: 'invalid' });
  assert.deepEqual(
    went().map((r) => r.tab),
    ['other', 'this-mac'],
  );
  assert.ok(calls.some((c) => c[0] === 'toast' && c[1] === BAD_LINK));
  calls.length = 0;
  await offer({ kind: 'code', code: 'ABCDEFGH', folder: '', activate: true });
  await offer({ kind: 'ssh', destination: 'lab', folder: '', activate: true });
  assert.deepEqual(went(), []);
  assert.equal(pendingConnectionLink()?.kind, 'ssh', 'the latest one is held');
  await act(async () => answer(true));
  await flush();
  assert.equal(pendingConnectionLink(), null);
  assert.equal((view.host.querySelector('input[aria-label="Machine"]') as HTMLInputElement).value, 'lab');
});
