// A bot made without a harness named (the first one, New bot) runs where harness "auto" would put a session: a
// subscription before pay per use, the default harness first among equals, and else where a new chat would start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { world } from './support/molly-ipc-world.ts';

const require = createRequire(import.meta.url);
const { ensureFirstBot, FIRST } = require('../electron/molly/firstBot.cjs');

const CREDITS = { limited: false, payPerUse: 'credits', fraction: null, units: null };
const PLAN = { limited: false, payPerUse: null, fraction: 0.6, units: 0.6 };

/** The orchestrator's view the pick reads: Codex on MoPilot credits and Claude Code on a plan, unless `o` says otherwise. */
function orchestrator(o: any = {}) {
  const checked: string[] = [];
  const caps: Record<string, any> = { codex: CREDITS, claude: PLAN, ...o.caps };
  return {
    checked,
    o: {
      kinds: () => ['codex', 'claude'],
      usable: async (k: string) => {
        checked.push(k);
        if (o.usableThrows) throw new Error('keychain locked');
        return o.usable ? o.usable(k) : true;
      },
      lacks: () => false,
      quota: (k: string) => caps[k] ?? null,
      prefs: () => ({}),
    },
  };
}

test('the first bot is made on a subscription harness, without the default harness’s model', async () => {
  const w = world({ readStateFn: () => ({ prefs: { defaultHarness: 'codex', model: 'gpt-6.2-sol', permission: 'default' } }) });
  w.live.orchestrator = orchestrator();
  // two reads of the page at once make one bot
  const [a, b]: any[] = await Promise.all([w.handlers.get('molly:state')!(), w.handlers.get('molly:state')!()]);
  assert.equal(a.value.bots.length, 1);
  assert.equal(b.value.bots.length, 1);
  assert.equal(a.value.bots[0].name, 'Molly');
  assert.equal(a.value.bots[0].harness, 'claude');
  assert.equal(a.value.bots[0].model, null);
  // with a bot made, the page reads no harness again
  w.live.orchestrator.checked.length = 0;
  await w.handlers.get('molly:state')!();
  assert.deepEqual(w.live.orchestrator.checked, []);
});

test('a paired phone that reads the bots before the page makes the first bot on the same pick', async () => {
  const w = world();
  w.live.orchestrator = orchestrator();
  const view: any = await w.live.mollyPhone.view();
  assert.equal(view.ok, true);
  assert.deepEqual(
    view.bots.map((b: any) => b.name),
    ['Molly'],
  );
  assert.equal(w.store.bots.list()[0].harness, 'claude');
});

test('the default harness on a plan with usage left keeps the first bot, with its model', async () => {
  const w = world({ readStateFn: () => ({ prefs: { defaultHarness: 'codex', model: 'gpt-6.2-sol', permission: 'default' } }) });
  w.live.orchestrator = orchestrator({ caps: { codex: PLAN } });
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.equal(state.bots[0].harness, 'codex');
  assert.equal(state.bots[0].model, 'gpt-6.2-sol');
});

test('New bot without a harness gets the pick; one named keeps it; with no usage left it is where a new chat starts, and the default after a failed check', async () => {
  const w = world();
  w.live.orchestrator = orchestrator();
  const picked: any = (await w.handlers.get('molly:create')!({ name: 'Scout' })).value;
  assert.equal(picked.harness, 'claude');
  const named: any = (await w.handlers.get('molly:create')!({ name: 'Tester', harness: 'codex' })).value;
  assert.equal(named.harness, 'codex');
  // no harness has usage left: the one that can run at all takes it until its reset, as a new chat would, and the default does when it can
  const spent = { caps: { claude: { ...PLAN, limited: true }, codex: { ...PLAN, limited: true } } };
  w.live.orchestrator = orchestrator({ ...spent, usable: (k: string) => k === 'claude' });
  assert.equal(((await w.handlers.get('molly:create')!({ name: 'Third' })).value as any).harness, 'claude');
  w.live.orchestrator = orchestrator(spent);
  assert.equal(((await w.handlers.get('molly:create')!({ name: 'Other' })).value as any).harness, 'codex');
  w.live.orchestrator = orchestrator({ usableThrows: true });
  assert.equal(((await w.handlers.get('molly:create')!({ name: 'Fourth' })).value as any).harness, 'codex');
  // no input at all is still a bot without a name, refused as before
  assert.match(((await w.handlers.get('molly:create')!()) as any).error.message, /needs a name/);
});

test('a first bot that fails on its picked harness is tried again on that harness, never on the default', async () => {
  // once the pick has checked the harnesses, the next read of the default harness (the try on the pick) fails once
  let armed = false;
  let failed = 0;
  const prefs = {
    get defaultHarness() {
      if (armed) {
        armed = false;
        failed += 1;
        throw new Error('prefs unreadable');
      }
      return 'codex';
    },
    model: 'gpt-6.2-sol',
    permission: 'default',
  };
  const w = world({ readStateFn: () => ({ prefs }) });
  w.live.orchestrator = orchestrator({ usable: (k: string) => (k === 'claude' && (armed = failed === 0), true) });
  const state: any = (await w.handlers.get('molly:state')!()).value;
  assert.equal(failed, 1);
  assert.equal(state.bots.length, 1);
  assert.equal(state.bots[0].harness, 'claude');
  assert.equal(state.bots[0].model, null);
});

test('with bots off, nothing is to be made and a pick that lands then makes nothing', () => {
  const w = world({ enabled: false });
  assert.equal(w.service.needsFirst(), false);
  w.service.makeFirst('claude');
  assert.deepEqual(w.store.bots.list(), []);
});

test('ensureFirstBot makes nothing when a bot exists, and reports a bot it can’t make', () => {
  const made: any[] = [];
  const errors: Error[] = [];
  const deps = {
    createBot: (input: any) => made.push(input),
    prefs: () => ({ defaultHarness: 'claude', model: 'claude-opus-5-5', permission: 'auto-review' }),
    onError: (e: Error) => errors.push(e),
  };
  const setting = { get: () => null, set: () => undefined };
  assert.deepEqual(ensureFirstBot({ bots: { list: () => [{ id: 'x' }] }, setting }, deps), [{ id: 'x' }]);
  ensureFirstBot({ bots: { list: () => [] }, setting }, deps);
  ensureFirstBot({ bots: { list: () => [] }, setting }, deps, 'acp:kimi');
  assert.deepEqual(made, [
    { ...FIRST, harness: 'claude', model: 'claude-opus-5-5', permission: 'auto-review' },
    { ...FIRST, harness: 'acp:kimi', model: null, permission: 'auto-review' },
  ]);
  ensureFirstBot({ bots: { list: () => [] }, setting }, { ...deps, createBot: () => assert.fail('bad harness') });
  assert.equal(errors.length, 1);
});
