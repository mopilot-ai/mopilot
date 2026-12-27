// A settling switch keeps its target on every composer surface: main marks `switching` for the gap between the cleared choice and the open target session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { switchTargetOf } from '../src/session/switchTarget.ts';

export const GUARDS = ['electron/session/controllerSwitch.cjs', 'src/session/switchTarget.ts'];

const require = createRequire(import.meta.url);
const { settleSwitch } = require('../electron/session/controllerSwitch.cjs');

const PS: any = { harness: 'acp:antigravity', model: 'gemini-4-hydrogen', modelLabel: 'Gemini 4 Hydrogen', mode: 'auto' };

test('the destination is the waiting switch, else the one main is settling, else none', () => {
  const other = { ...PS, harness: 'codex' };
  assert.equal(switchTargetOf({ pendingSwitch: PS, switching: other }), PS);
  assert.equal(switchTargetOf({ pendingSwitch: null, switching: other }), other);
  assert.equal(switchTargetOf({ pendingSwitch: null }), null);
  assert.equal(switchTargetOf({ pendingSwitch: null, switching: null }), null);
});

/** A controller with just what settleSwitch reads; `perform` decides how the switch ends, and `seen` what the session held while it ran. */
function controller(perform: (state: any) => Promise<any>) {
  let state: any = { pendingSwitch: PS, switching: null, queue: [] };
  const patches: any[] = [];
  const c = {
    state: {
      get: () => state,
      patch: (_id: string, p: any) => {
        patches.push(p);
        state = { ...state, ...p };
      },
    },
    rts: new Map(),
    rt: () => ({}),
    ref: () => ({ kind: 'acp:opencode' }),
    invalidate() {},
    switcher: { perform: () => perform(state) },
  };
  return { c, patches, now: () => state };
}

test('a settled switch is the target from the cleared choice until the session is open, in one patch each way', async () => {
  let during: any = null;
  const { c, patches, now } = controller(async (s) => {
    during = { ...s };
    return { ready: true };
  });
  const out = await settleSwitch(c, 'chat', { text: 'hi', opts: {} }, PS, () => false);
  assert.equal(out.res, undefined);
  // the chip is gone, the destination is not: no frame reads neither
  assert.equal(during.pendingSwitch, null);
  assert.equal(switchTargetOf(during), PS);
  assert.deepEqual(patches, [{ pendingSwitch: null, switching: PS }, { switching: null }]);
  assert.equal(switchTargetOf(now()), null);
});

test('a switch that does not settle gives the choice back in the same patch that ends the mark', async () => {
  const { c, patches, now } = controller(async () => ({ ready: false, error: 'agy did not start' }));
  const out = await settleSwitch(c, 'chat', { text: 'hi', opts: {} }, PS, () => false);
  assert.equal(out.res.error, 'agy did not start');
  assert.deepEqual(patches.at(-1), { pendingSwitch: PS, switching: null });
  assert.equal(switchTargetOf(now()), PS);
});

test('a switch that throws, or one replaced meanwhile, still ends the mark', async () => {
  const thrown = controller(async () => {
    throw new Error('boom');
  });
  await assert.rejects(
    settleSwitch(thrown.c, 'chat', { text: 'hi', opts: {} }, PS, () => false),
    /boom/,
  );
  assert.deepEqual(thrown.patches.at(-1), { pendingSwitch: PS, switching: null });
  // the user picked another switch while this one ran: theirs stays, the mark goes
  const other = { ...PS, harness: 'claude' };
  const replaced = controller(async (s) => {
    s.pendingSwitch = other;
    return { ready: false };
  });
  await settleSwitch(replaced.c, 'chat', { text: 'hi', opts: {} }, PS, () => false);
  assert.deepEqual(replaced.patches.at(-1), { switching: null });
});

test("earlier pictures a switch sends again go in the message's options for the agent, never among the user's attachments", async () => {
  const { c } = controller(async () => ({ ready: true, images: ['/p/a.png', '/p/b.png'] }));
  const own = [{ kind: 'image', path: '/p/b.png' }];
  const first = await settleSwitch(c, 'chat', { text: 'hi', attachments: own, opts: {} }, PS, () => false);
  assert.deepEqual(first.item.attachments, own, "the user's own attachments are not touched");
  assert.deepEqual(first.item.opts.handoffImages, ['/p/a.png', '/p/b.png']);
  // a retry sets the same list again, never a longer one
  const retry = await settleSwitch(c, 'chat', first.item, PS, () => false);
  assert.deepEqual(retry.item.opts.handoffImages, ['/p/a.png', '/p/b.png']);
  const none = controller(async () => ({ ready: true }));
  const plain = await settleSwitch(none.c, 'chat', { text: 'hi', opts: {} }, PS, () => false);
  assert.equal(plain.item.opts.handoffImages, undefined);
  assert.equal(plain.item.attachments?.length ?? 0, 0);
});
