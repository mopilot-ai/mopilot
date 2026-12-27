// At startup main serves cards' pages from their own scheme, holds their frames in place and gives a card's page no permission.
import { test, mock, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadMain, unloadMain } from './support/electron-main-harness.ts';

after(() => unloadMain());

const calls = (fn: any) => fn.mock.calls.map((c: any) => c.arguments);

test('the scheme, its handler and the permission handlers', async () => {
  mock.method(console, 'warn', () => {});
  const h = await loadMain();
  const schemes = calls(h.electron.protocol.registerSchemesAsPrivileged)[0][0];
  assert.deepEqual(schemes.find((s: any) => s.scheme === 'mopilot-app')?.privileges, { standard: true, secure: true });
  await h.ready();
  const serve = calls(h.electron.protocol.handle).find((c: any[]) => c[0] === 'mopilot-app')?.[1];
  assert.equal(serve({ url: 'mopilot-app://nobody/', method: 'GET' }).status, 404);
  const session = h.electron.session.defaultSession;
  const check = calls(session.setPermissionCheckHandler)[0][0];
  assert.equal(check(null, 'media', 'mopilot-app://t'), false);
  assert.equal(check(null, 'media', 'file://'), true);
  let got: boolean | undefined;
  calls(session.setPermissionRequestHandler)[0][0](null, 'clipboard-read', (v: boolean) => (got = v), {
    requestingUrl: 'mopilot-app://t/',
  });
  assert.equal(got, false);
});
