// A basic harness's quota notice (shared/acpStop.mjs): the harness's own last line naming its limit, the reset a limit's
// words name, and the controller passing both to its limit hook (electron/session/controllerEvents.cjs), and the
// identity driver carrying what main read of its plan (electron/identity/drivers/acp.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SessionStore } = require('../electron/session/state.cjs');
const { ChatController } = require('../electron/session/controller.cjs');
const { AcpDriver } = require('../electron/identity/drivers/acp.cjs');
const { installClock } = require('../electron/platform/ports/clock.cjs');
const { isQuotaNotice, limitResetAt, quotaNoticeLine } = await import('../shared/acpStop.mjs');

const AT = 1_800_000_000_000;

test("a harness's own account notice ends the reply; a model's own quota, or other prose naming one, is not the harness's", () => {
  assert.equal(
    quotaNoticeLine('Done.\n⚠ Individual quota reached. Please upgrade. Resets in 2h30m0s.'),
    '⚠ Individual quota reached. Please upgrade. Resets in 2h30m0s.',
  );
  assert.equal(isQuotaNotice('⚠️ Individual quota reached.'), true);
  assert.equal(isQuotaNotice('⚠Individual quota reached'), true);
  // one model out leaves the harness's other models
  assert.equal(isQuotaNotice('⚠️ You have exhausted your quota on this model.'), false);
  assert.equal(isQuotaNotice('Individual quota reached.'), false);
  assert.equal(isQuotaNotice('⚠ Individual quota reached.\nBut then the model went on.'), false);
  assert.equal(isQuotaNotice(`⚠ Individual quota reached. ${'x'.repeat(2100)}`), false);
  assert.equal(isQuotaNotice(''), false);
  assert.equal(isQuotaNotice(null), false);
});

test('the reset a limit names: a relative wait in any of its spellings, counted from when it was seen', () => {
  const h = 3_600_000;
  const m = 60_000;
  assert.equal(limitResetAt('Resets in 2h30m0s.', AT), AT + 2.5 * h);
  assert.equal(limitResetAt('quota reset after 3 hours, and 5 minutes', AT), AT + 3 * h + 5 * m);
  assert.equal(limitResetAt('Please retry in 45s', AT), AT + 45_000);
  assert.equal(limitResetAt('retry in 1.5 days', AT), AT + 1.5 * 86_400_000);
  assert.equal(limitResetAt('retry in 1500ms', AT), AT + 1500);
  assert.equal(limitResetAt('retry in 2 milliseconds', AT), AT + 2);
  assert.equal(limitResetAt('resets in 10 mins 3 secs', AT), AT + 10 * m + 3000);
  assert.equal(limitResetAt('resets in 1d 2hrs', AT), AT + 86_400_000 + 2 * h);
  assert.equal(limitResetAt('Resets in 1 minute', AT), AT + m);
  // none named, nothing after the lead, zero, or implausibly far
  assert.equal(limitResetAt('quota reached', AT), null);
  assert.equal(limitResetAt('resets in a while', AT), null);
  assert.equal(limitResetAt('resets in 0s', AT), null);
  assert.equal(limitResetAt('resets in 90 days', AT), null);
  assert.equal(limitResetAt(null, AT), null);
});

/** A ChatController with one Kimi chat, and what its limit hook heard. */
function controller() {
  const state = new SessionStore();
  const rec = { id: 'acp1', segments: [{ kind: 'acp:kimi', nativeId: 'acp1' }] };
  const limits: unknown[][] = [];
  const c = new ChatController({
    state,
    chats: { record: () => rec, records: new Map([['acp1', rec]]) },
    codex: {},
    claudeTurns: {},
    acpTurns: {},
    acp: { send: async () => true, cancel: () => true },
    notify: () => undefined,
    onLimit: (...a: unknown[]) => limits.push(a),
  });
  state.patch('acp1', { plan: false });
  return { c, limits };
}

test("a turn ending on limit words, or on the harness's notice, tells the limit hook its reset; others don't", (t) => {
  const previous = installClock({ now: () => AT, setTimeout, clearTimeout, setInterval, clearInterval });
  t.after(() => installClock(previous));
  const { c, limits } = controller();
  const key = 'acp:kimi:acp1';
  const turn = (id: string, text: string | null, end: Record<string, unknown>) => {
    c.onAcpEvent({ key, kind: 'turnStart', turnId: id });
    if (text)
      c.onAcpEvent({ key, kind: 'update', turnId: id, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } });
    c.onAcpEvent({ key, kind: 'turnEnd', turnId: id, ...end });
  };
  turn('t1', null, { stopReason: 'error', error: 'Usage limit reached. Please retry in 30s' });
  turn('t2', 'Working.\n⚠ Individual quota reached. Resets in 1h0m0s.', { stopReason: 'end_turn' });
  // the reply's own prose may name another wait: only the notice line's counts
  turn('t3', 'The CI bot says retry in 3 days.\n⚠ Individual quota reached. Resets in 2h30m0s.', { stopReason: 'end_turn' });
  turn('t4', '⚠ Individual quota reached.', { stopReason: 'end_turn' });
  // a model's own quota, the model's prose, a stop and a chat on a machine are no limit here
  turn('t5', '⚠ You have exhausted your quota on this model.', { stopReason: 'end_turn' });
  turn('t6', 'Your quota is fine. Resets in 1h.', { stopReason: 'end_turn' });
  turn('t7', '⚠ Individual quota reached.', { stopReason: 'cancelled' });
  turn('t8', null, { stopReason: 'error', error: 'usage limit', onMachine: true });
  // limit words that aren't text are not read for a reset
  turn('t9', 'Retry in 5m\n⚠ Individual quota reached.', { stopReason: 'error', error: { message: 'boom' } });
  assert.deepEqual(limits, [
    ['acp1', { resetsAt: AT + 30_000 }],
    ['acp1', { resetsAt: AT + 3_600_000 }],
    ['acp1', { resetsAt: AT + 2.5 * 3_600_000 }],
    ['acp1', { resetsAt: null }],
    ['acp1', { resetsAt: null }],
  ]);
});

test("the identity driver's instance carries what main read of the harness's plan, when it can read it", () => {
  const list = () => [
    { id: 'kimi', label: 'Kimi Code', state: 'admitted' },
    { id: 'gemini', state: 'admitted' },
  ];
  const usage = (id: string) => (id === 'kimi' ? { left: 0, limited: true, limitedUntil: AT } : null);
  const [kimi, gemini] = new AcpDriver({ list, usage }).instances();
  assert.deepEqual([kimi.left, kimi.limited, kimi.limitedUntil], [0, true, AT]);
  assert.deepEqual([gemini.left, gemini.limited, 'limitedUntil' in gemini], [null, false, false]);
  const [plain] = new AcpDriver({ list }).instances();
  assert.deepEqual([plain.left, plain.limited], [null, false]);
});

test("a turn end that carries the harness's own reading of its quota tells the limit hook that reset, a stop does not", () => {
  const { c, limits } = controller();
  const key = 'acp:kimi:acp1';
  c.onAcpEvent({ key, kind: 'turnStart', turnId: 'q1' });
  c.onAcpEvent({ key, kind: 'turnEnd', turnId: 'q1', stopReason: 'end_turn', limit: { resetsAt: AT + 5, upgradeUri: 'https://up' } });
  c.onAcpEvent({ key, kind: 'turnStart', turnId: 'q2' });
  c.onAcpEvent({ key, kind: 'turnEnd', turnId: 'q2', stopReason: 'error', limit: {} });
  c.onAcpEvent({ key, kind: 'turnStart', turnId: 'q3' });
  c.onAcpEvent({ key, kind: 'turnEnd', turnId: 'q3', stopReason: 'cancelled', limit: { resetsAt: AT } });
  assert.deepEqual(limits, [
    ['acp1', { resetsAt: AT + 5 }],
    ['acp1', { resetsAt: null }],
  ]);
});
