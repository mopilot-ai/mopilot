// The providers MoPilot's opencode service lists (electron/harness/opencode): the catalog and the auth methods together, how each connected
// one is connected (a key's last four characters, a browser sign-in, the environment), what can be removed; 1.x and 2.x. Fake server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serviceOn } from './support/opencode-fakes.ts';

const AUTH = {
  openai: [
    { type: 'oauth', label: 'ChatGPT (browser)' },
    { type: 'oauth', label: 'ChatGPT (headless)' },
    { type: 'api', label: 'Manually enter API Key' },
  ],
  zed: [{ type: 'wellknown' }, { type: 'api' }],
  odd: 'x',
};
const KEY = [{ index: 0, kind: 'key', label: 'API key' }];

test('every provider in the catalog is listed, by name: those a plugin signs in keep their ways, the rest take a key (1.x)', async (t) => {
  // /provider/auth names a handful; /provider lists hundreds, among them the ones that take a plain key
  const free = { cost: { input: 0 } };
  const paid = { cost: { input: 2 } };
  const { service } = await serviceOn(
    t,
    ({ url }) =>
      url === '/global/health'
        ? [200, { version: '1.19.3' }]
        : url === '/provider/auth'
          ? [200, AUTH]
          : [
              200,
              {
                all: [
                  { id: 'openai', name: 'OpenAI', source: 'api', models: { a: paid } },
                  {
                    id: 'anthropic',
                    name: 'Anthropic',
                    source: 'api',
                    key: 'sk-ant-api03-SECRETSECRET-abcd',
                    models: { a: paid, b: paid },
                  },
                  {
                    id: 'opencode',
                    name: 'OpenCode Zen',
                    source: 'custom',
                    models: { f: free, g: free, h: paid, j: 'junk', k: { cost: 'free' }, m: { cost: { input: 'free' } } },
                  },
                  { id: 'zed', name: 'Zed', source: 'api', key: 'short' },
                  { id: 'plain', name: 'Plain', key: 'sk-plain-0000000000-wxyz' },
                  { id: 'bare', name: 4, source: 'env', key: 7, models: 'x' },
                  { name: 'x' },
                  7,
                ],
                connected: ['opencode', 'anthropic', 'openai', 'zed', 'bare', 'plain'],
              },
            ],
    { popular: ['openai', 'anthropic'] },
  );
  assert.deepEqual(await service.providers(), [
    {
      id: 'anthropic',
      name: 'Anthropic',
      connected: true,
      methods: KEY,
      models: 2,
      builtin: false,
      removable: true,
      popular: 1,
      via: 'key',
      last4: 'abcd',
    },
    {
      id: 'bare',
      name: 'bare',
      connected: true,
      methods: KEY,
      models: 0,
      builtin: false,
      removable: false,
      popular: null,
      via: 'other',
      last4: null,
    },
    {
      id: 'odd',
      name: 'odd',
      connected: false,
      methods: KEY,
      models: 0,
      builtin: false,
      removable: true,
      popular: null,
      via: null,
      last4: null,
    },
    {
      id: 'openai',
      name: 'OpenAI',
      connected: true,
      methods: [
        { index: 0, kind: 'browser', label: 'ChatGPT (browser)' },
        { index: 1, kind: 'browser', label: 'ChatGPT (headless)' },
        { index: 2, kind: 'key', label: 'Manually enter API Key' },
      ],
      models: 1,
      builtin: false,
      removable: true,
      popular: 0,
      via: 'browser',
      last4: null,
    },
    {
      id: 'opencode',
      name: 'OpenCode Zen',
      connected: true,
      methods: KEY,
      models: 2,
      builtin: true,
      removable: false,
      popular: null,
      via: 'other',
      last4: null,
    },
    {
      id: 'plain',
      name: 'Plain',
      connected: true,
      methods: KEY,
      models: 0,
      builtin: false,
      removable: true,
      popular: null,
      via: 'key',
      last4: 'wxyz',
    },
    {
      id: 'zed',
      name: 'Zed',
      connected: true,
      methods: [{ index: 1, kind: 'key', label: 'api' }],
      models: 0,
      builtin: false,
      removable: true,
      popular: null,
      via: 'key',
      last4: null,
    },
  ]);
  // a key's end is all that leaves: the key itself is in no row
  assert.equal(JSON.stringify(await service.providers()).includes('SECRET'), false);
});
