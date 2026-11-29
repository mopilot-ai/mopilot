// MiMo Code reads Signed out until it has a provider: its sessions open with no credential, and its turns then end silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { INIT, dir, fakeSpawn } from './support/acp-host/fixture.ts';

const require = createRequire(import.meta.url);
const Q = require('../electron/harness/quirks/index.cjs');
const mimo = require('../electron/harness/quirks/mimo.cjs');
const { probe } = require('../electron/harness/admission.cjs');
const { hasProvider } = mimo._test;

const missing = () => {
  throw Object.assign(new Error('nope'), { code: 'ENOENT' });
};
/** A reader over a fixed set of files; any other path is missing. */
const files =
  (map: Record<string, string>) =>
  (file: string): string => {
    if (Object.hasOwn(map, file)) return map[file];
    return missing();
  };

test('MiMo Code quirks load over its descriptor and pass validation, with its login command and setup', () => {
  const q = Q.quirks('mimo');
  assert.deepEqual(Q.validate(q), []);
  assert.deepEqual(q.args, ['acp']);
  assert.deepEqual(q.loginCommand, ['mimo', 'auth', 'login']);
  assert.match(q.setup.reason, /mimo auth login/);
  assert.equal(q.setup.ready({ env: { HOME: '/nowhere', XIAOMI_API_KEY: 'k' } }), true);
});

test('MiMo Code has a provider with a key in the environment, a login, or a provider in its own settings', () => {
  const home = '/h';
  const auth = path.join(home, '.local/share/mimocode/auth.json');
  const config = path.join(home, '.config/mimocode/mimocode.json');
  const configc = path.join(home, '.config/mimocode/mimocode.jsonc');
  assert.ok(mimo._test.KEY_VARS.includes('XIAOMI_API_KEY') && mimo._test.KEY_VARS.includes('ANTHROPIC_API_KEY'));
  for (const key of mimo._test.KEY_VARS) assert.equal(hasProvider({ env: { HOME: home, [key]: 'k' } }, { read: missing }), true);
  assert.equal(hasProvider({ env: { HOME: home, XIAOMI_API_KEY: '' } }, { read: missing }), false);
  assert.equal(hasProvider({ env: { HOME: home } }, { read: files({ [auth]: '{"xiaomi":{"type":"api"}}' }) }), true);
  assert.equal(hasProvider({ env: { HOME: home } }, { read: files({ [auth]: '{}' }) }), false);
  assert.equal(hasProvider({ env: { HOME: home } }, { read: files({ [auth]: 'null' }) }), false);
  assert.equal(hasProvider({ env: { HOME: home } }, { read: files({ [auth]: 'not json' }) }), false);
  assert.equal(hasProvider({ env: { HOME: home } }, { read: files({ [config]: '{ "provider": { "anthropic": {} } }' }) }), true);
  assert.equal(hasProvider({ env: { HOME: home } }, { read: files({ [configc]: '// mine\n{ "provider" : {} }' }) }), true);
  assert.equal(hasProvider({ env: { HOME: home } }, { read: files({ [config]: '{ "model": "x" }' }) }), false);
  // XDG folders and MIMOCODE_CONFIG win over the home defaults
  const xdg = { HOME: home, XDG_DATA_HOME: '/d', XDG_CONFIG_HOME: '/c' };
  assert.equal(hasProvider({ env: xdg }, { read: files({ '/d/mimocode/auth.json': '{"a":1}' }) }), true);
  assert.equal(hasProvider({ env: xdg }, { read: files({ [auth]: '{"a":1}' }) }), false);
  assert.equal(hasProvider({ env: xdg }, { read: files({ '/c/mimocode/mimocode.json': '{"provider":{}}' }) }), true);
  const plain = path.join(home, '.config/mimocode/config.json');
  assert.equal(hasProvider({ env: { HOME: home } }, { read: files({ [plain]: '{"provider":{"x":{}}}' }) }), true);
  // on Windows its home is the profile folder, whatever HOME a Unix-style shell set
  const win = { HOME: '/msys/home', USERPROFILE: '/Users/me' };
  const winAuth = path.join('/Users/me', '.local/share/mimocode/auth.json');
  assert.equal(hasProvider({ env: win }, { read: files({ [winAuth]: '{"a":1}' }), platform: 'win32' }), true);
  assert.equal(hasProvider({ env: win }, { read: files({ [winAuth]: '{"a":1}' }), platform: 'linux' }), false);
  const own = { HOME: home, MIMOCODE_CONFIG: '/own.json' };
  assert.equal(hasProvider({ env: own }, { read: files({ '/own.json': '{"provider":{}}' }) }), true);
});

test('MiMo Code without HOME looks in the user home, and a failed read other than a missing file reads as no provider', () => {
  const seen: string[] = [];
  assert.equal(
    hasProvider(
      { env: {} },
      {
        read: (file: string) => {
          seen.push(file);
          throw Object.assign(new Error('denied'), { code: 'EACCES' });
        },
      },
    ),
    false,
  );
  assert.equal(seen[0], path.join(os.homedir(), '.local/share/mimocode/auth.json'));
  seen.length = 0;
  hasProvider({ env: {} }, { read: (file: string) => (seen.push(file), missing()), platform: 'win32' });
  assert.equal(seen[0], path.join(os.homedir(), '.local/share/mimocode/auth.json'));
  // the default reader: nothing under a folder that doesn't exist
  assert.equal(hasProvider({ env: { HOME: path.join(dir, 'no-such-home') } }), false);
});

test('MiMo Code whose session opens with no provider reads Signed out with how to sign in, and Ready once it has one', async () => {
  const run = (env: Record<string, string>) =>
    probe('mimo', {
      quirks: Q.quirks,
      resolveBin: () => '/tools/mimo',
      env: () => env,
      dataDir: dir,
      spawnFn: fakeSpawn({
        initialize: () => INIT({ loadSession: true }),
        'session/new': () => ({ sessionId: 's1', models: { currentModelId: 'xiaomi/mimo', availableModels: [] } }),
      }).spawnFn,
      tools: { prepare: async () => ({ mcpServers: [] }), admission: async () => true, end: () => {} },
    });
  const out = await run({ HOME: path.join(dir, 'no-such-home') });
  assert.equal(out.state, 'signin');
  assert.equal(out.reason, mimo.setup.reason);
  const ready = await run({ HOME: path.join(dir, 'no-such-home'), XIAOMI_API_KEY: 'k' });
  assert.equal(ready.state, 'admitted');
});
