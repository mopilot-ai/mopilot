// DO_NOT_TRACK on update checks: beta and dogfood checks name no install and carry no sign-in token
// (electron/app/updates.cjs hands the Updater neither; electron/updates/updater.cjs sends only what it is given).
import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { make } from './support/updater/fixture.ts';

let options: any;
mock.module('../electron/updates/updater.cjs', {
  namedExports: {
    Updater: class {
      channel = 'stable';
      state = { status: 'idle' };
      constructor(o: unknown) {
        options = o;
      }
      configure() {
        return this.state;
      }
    },
  },
});
const { createUpdates } = await import('../electron/app/updates.cjs');

const saved = process.env.DO_NOT_TRACK;
afterEach(() => {
  if (saved === undefined) delete process.env.DO_NOT_TRACK;
  else process.env.DO_NOT_TRACK = saved;
});

const open = () => {
  createUpdates({
    app: { getPath: () => '/unused', getVersion: () => '1.0.0', on: () => {} },
    win: { mainWindow: () => null, viewedBy: new Map(), windows: new Set() },
    readState: () => ({ prefs: {} }),
    live: { mopilot: { status: () => ({ user: null }), accessToken: async () => 'tok' } },
  } as any).openUpdates();
  return options;
};

test('the app gives the Updater an install id and a token, unless DO_NOT_TRACK is 1 or true', async () => {
  delete process.env.DO_NOT_TRACK;
  let o = open();
  assert.equal(typeof o.installId, 'string');
  assert.ok(o.installId.length > 0);
  assert.equal(await o.token(), 'tok');
  for (const v of ['1', 'true']) {
    process.env.DO_NOT_TRACK = v;
    o = open();
    assert.equal(o.installId, '', v);
    assert.equal(o.token, undefined, v);
  }
  process.env.DO_NOT_TRACK = '0';
  assert.ok(open().installId.length > 0, 'only 1 or true opts out');
});

test('an Updater with no install id asks the beta and dogfood feeds without iid or a header', async () => {
  const { u } = make({ installId: '', token: undefined });
  for (const channel of ['beta', 'dogfood']) {
    assert.doesNotMatch(u.feedUrl(channel), /iid=/, channel);
    assert.match(u.feedUrl(channel), /channel=/);
    assert.deepEqual(await u.authHeaders(channel), {}, channel);
  }
  const named = make({ installId: 'iid-1', token: async () => 'tok' }).u;
  assert.match(named.feedUrl('beta'), /iid=iid-1/);
  assert.deepEqual(await named.authHeaders('dogfood'), { authorization: 'Bearer tok' });
});
