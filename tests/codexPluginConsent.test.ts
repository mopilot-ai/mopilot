// Nothing of MoPilot's goes into Codex before the user says yes (electron/plugins/codexMirror.cjs, agentConsent.cjs):
// unasked and refused plugins wait in main, a profile that already has them is never asked, and a no takes them out
// again. The fake app-server behaves as codex-cli 0.162 did against a scratch CODEX_HOME. Data is made up.
import { createRequire } from 'node:module';
import os from 'node:os';
import {
  test,
  assert,
  fs,
  path,
  tmp,
  write,
  plugin,
  install,
  setup,
  answered,
  CodexPluginMirror,
} from './support/codex-plugin-mirror-fixture.ts';

const require = createRequire(import.meta.url);
const { createAgentConsent } = require('../electron/plugins/agentConsent.cjs');
const { codexPluginMirror, pluginService } = require('../electron/plugins/service.cjs');
const { register } = require('../electron/app/ipc/plugins.cjs');

const withServer = (name: string) => {
  const root = plugin(name);
  write(path.join(root, '.mcp.json'), JSON.stringify({ mcpServers: { [name]: { command: 'node' } } }));
  return root;
};

test('each agent has its own saved answer; an unreadable file asks again and only yes or no is saved', () => {
  const dir = path.join(tmp(), 'plugins');
  const consent = createAgentConsent({ dir: () => dir });
  assert.equal(consent.get('codex'), null);
  consent.set('codex', 'declined');
  consent.set('other', 'granted');
  assert.equal(createAgentConsent({ dir: () => dir }).get('codex'), 'declined');
  assert.equal(consent.get('other'), 'granted');
  assert.throws(() => consent.set('codex', 'maybe'), /Not an answer: maybe/);
  assert.equal(consent.get('codex'), 'declined');
  fs.writeFileSync(path.join(dir, 'agent-consent.json'), '{"codex":"yes"}');
  assert.equal(consent.get('codex'), null);
  fs.writeFileSync(path.join(dir, 'agent-consent.json'), '{');
  assert.equal(consent.get('codex'), null);
});

test('unasked, nothing is written to Codex and the plugins wait; a yes installs them', async () => {
  let announced = 0;
  const consent = answered(null);
  const t = setup({ consent, changed: () => announced++ });
  await install(t.store, plugin('tidy'));
  await install(t.store, plugin('stripe'));
  await t.mirror.sync();
  assert.deepEqual(t.methods(), ['plugin/list'], 'no marketplace added, nothing installed');
  assert.equal(t.mirror.states['tidy@acme'].state, 'waiting');
  assert.equal(t.mirror.states['stripe@acme'].state, 'alreadyOn', "Codex's own copy needs no answer");
  assert.deepEqual(t.mirror.consentView(), {
    decision: null,
    plugins: [{ name: 'tidy', displayName: 'tidy' }],
    servers: false,
    error: null,
  });
  assert.equal(announced, 1);
  await t.mirror.sync();
  assert.equal(announced, 1, 'nothing moved, nothing announced');
  assert.deepEqual(consent.sets, []);

  await t.mirror.decide('granted');
  assert.ok(t.methods().includes('plugin/install'));
  assert.equal(t.mirror.states['tidy@acme'].state, 'installed');
  assert.deepEqual(t.mirror.consentView(), { decision: 'granted', plugins: [], servers: false, error: null });
  assert.equal(announced, 3, 'the answer, then what it changed');
});

test('a no is kept, adds nothing and says a server is missing; a later yes still works', async () => {
  const t = setup({ consent: answered(null) });
  await install(t.store, withServer('tools'));
  await t.mirror.decide('declined');
  assert.deepEqual(t.methods(), ['plugin/list']);
  assert.equal(t.mirror.states['tools@acme'].state, 'off');
  assert.deepEqual(t.mirror.consentView(), {
    decision: 'declined',
    plugins: [{ name: 'tools', displayName: 'tools' }],
    servers: true,
    error: null,
  });
  assert.deepEqual(t.mirror.threadConfig(), {}, 'nothing of ours in Codex to switch off');
  await t.mirror.decide('granted');
  assert.equal(t.mirror.states['tools@acme'].state, 'installed');
});

test('a plugin Codex refused stays on the card with why, and another yes puts it in', async () => {
  const t = setup({ consent: answered(null) });
  await install(t.store, withServer('tools'));
  const held = { decision: 'granted', plugins: [{ name: 'tools', displayName: 'tools' }], servers: true };
  t.codex.fail['marketplace/add'] = 'config.toml is locked';
  assert.deepEqual(await t.mirror.decide('granted'), { running: true, error: 'Config.toml is locked.' });
  assert.deepEqual(t.mirror.consentView(), { ...held, error: 'Config.toml is locked.' });
  delete t.codex.fail['marketplace/add'];
  t.codex.fail['plugin/install'] = 'busy';
  await t.mirror.decide('granted');
  assert.deepEqual(t.mirror.consentView(), { ...held, error: 'Busy.' });
  delete t.codex.fail['plugin/install'];
  assert.deepEqual(await t.mirror.decide('granted'), { running: true, error: null });
  assert.deepEqual(t.mirror.consentView(), { decision: 'granted', plugins: [], servers: false, error: null });
  // one an older version recorded is named by its Codex id
  t.mirror.states = { 'tidy@acme': { codexId: 'tidy@mopilot-acme', path: '/gone', state: 'failed', error: 'Busy.' } };
  assert.equal(t.mirror.consentView().plugins[0].name, 'tidy');
});

test('a yes while Codex is not running is kept, and says that it has not reached it', async () => {
  const consent = answered(null);
  const t = setup({ consent });
  await install(t.store, plugin('tidy'));
  t.mirror.attach({ request: t.codex.request, connected: () => false });
  assert.deepEqual(await t.mirror.decide('granted'), { running: false, error: null });
  assert.deepEqual([consent.sets, t.methods()], [['granted'], []]);
});

test('a no after a yes takes everything out of Codex, and threads switch off what cannot be removed', async () => {
  const t = setup();
  await install(t.store, plugin('tidy'));
  await t.mirror.sync();
  t.codex.fail['plugin/uninstall'] = 'busy';
  await t.mirror.decide('declined');
  assert.equal(t.mirror.states['tidy@acme'].state, 'removeFailed');
  assert.deepEqual(t.mirror.threadConfig(), { plugins: { 'tidy@mopilot-acme': { enabled: false } } });
  delete t.codex.fail['plugin/uninstall'];
  await t.mirror.sync();
  assert.equal(t.codex.markets.size, 0, 'the marketplace is forgotten too');
  assert.equal(t.mirror.states['tidy@acme'].state, 'off');
});

test('a profile whose plugins are already in Codex is not asked', async () => {
  const first = setup();
  await install(first.store, plugin('tidy'));
  await first.mirror.sync();
  // upgraded: the installs are there, no answer is
  const consent = answered(null);
  const upgraded = new CodexPluginMirror({ store: first.store, request: first.codex.request, connected: () => true, consent });
  fs.rmSync(upgraded.stateFile());
  upgraded.states = {};
  await upgraded.sync();
  assert.deepEqual(consent.sets, ['granted']);
  assert.equal(upgraded.states['tidy@acme'].state, 'installed');

  // the record of an earlier install is enough, even when Codex has since lost it
  for (const state of ['installed', 'removeFailed']) {
    const recorded = answered(null);
    const t = setup({ consent: recorded });
    t.mirror.states = { 'tidy@acme': { codexId: 'tidy@mopilot-acme', path: '/gone', state } };
    await t.mirror.sync();
    assert.deepEqual(recorded.sets, ['granted'], state);
  }
});

test('a mirror given nowhere to keep answers starts unasked and keeps one while it lives', async () => {
  const t = setup();
  await install(t.store, plugin('tidy'));
  const bare = new CodexPluginMirror({ store: t.store, request: t.codex.request, connected: () => true });
  await bare.sync();
  assert.equal(bare.consentView().decision, null);
  await bare.decide('granted');
  assert.equal(bare.consentView().decision, 'granted');
});

test("main's mirror keeps the answer beside the plugin store and tells the windows", async () => {
  const dir = tmp();
  const o = pluginService().store.o;
  const real = o.dir;
  const heard: unknown[] = [];
  const stop = pluginService().subscribe((e: unknown) => heard.push(e));
  o.dir = () => dir;
  try {
    const mirror = codexPluginMirror();
    mirror.attach({ connected: () => false, request: async () => ({}) });
    await mirror.decide('declined');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'agent-consent.json'), 'utf8')).codex, 'declined');
    assert.equal(mirror.consentView().decision, 'declined');
    assert.deepEqual(heard, [{ codex: true }]);
  } finally {
    o.dir = real;
    stop();
  }
});

test('the card reads the answer with the file it is about, and saves it through the mirror', async () => {
  const handlers = new Map<string, (...a: unknown[]) => any>();
  const saved: unknown[] = [];
  const mirror = () => ({
    consentView: () => ({ decision: null, plugins: [], servers: false }),
    decide: async (d: unknown) => void saved.push(d),
  });
  const ipc = (codexHome?: string) =>
    register(
      {} as never,
      {
        handle: (ch: string, fn: (...a: unknown[]) => unknown) => handlers.set(ch, fn),
        broadcastAll: () => undefined,
        ...(codexHome === undefined ? {} : { shellEnv: { childEnv: () => ({ CODEX_HOME: codexHome }) } }),
      },
      { service: { subscribe: () => () => undefined, store: {} }, delivery: {}, mirror },
    );
  ipc();
  assert.equal(handlers.get('plugins:codexConsent')!().file, path.join('~', '.codex', 'config.toml'));
  ipc(path.join(os.homedir(), 'elsewhere'));
  assert.equal(handlers.get('plugins:codexConsent')!().file, path.join('~', 'elsewhere', 'config.toml'));
  ipc('/srv/codex');
  assert.equal(handlers.get('plugins:codexConsent')!().file, path.join('/srv/codex', 'config.toml'));
  await handlers.get('plugins:codexConsentSet')!('granted');
  assert.deepEqual(saved, ['granted']);
});

test('whether a waiting plugin brings a server is read from its plan for Codex, else from the plugin itself', async () => {
  const planned = (codex: Record<string, unknown>) => ({ mcpServers: {}, execution: { plans: { codex: { mcpServers: codex } } } });
  const server = { x: { command: 'node' } };
  for (const [of, brings] of [
    [planned(server), true],
    [planned({}), false],
    [{ mcpServers: server }, true],
    [{ mcpServers: {} }, false],
  ] as const) {
    const dir = tmp();
    const spec = { name: 'planned', displayName: 'Planned', agents: [], ...of };
    const store = {
      o: { dir: () => dir },
      reserveFor: async () => ({ deliver: [{ id: 'planned@acme', path: dir, spec }], withheld: [], error: null }),
      release: async () => undefined,
    };
    const mirror = new CodexPluginMirror({ store, request: async () => ({ marketplaces: [] }), connected: () => true });
    await mirror.sync();
    assert.equal(mirror.consentView().servers, brings);
  }
});
