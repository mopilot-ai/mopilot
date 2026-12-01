// A chat that leaves plan mode on a harness whose own switch reminder covers only its build agent (opencode, #5937) tells the
// model once, ahead of the first prompt after the switch; a reopened session counts the mode its transcript ended on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { afterPlanBlock, takeAfterPlan } = require('../electron/harness/acp/afterPlan.cjs');
const { sendPrompt } = require('../electron/harness/acp/prompt.cjs');
const { applySettings } = require('../electron/harness/acp/settings.cjs');
const Q = require('../electron/harness/quirks/index.cjs');

const NOTE = 'plan is over';
const quirks = { plan: { configOption: 'mode', value: 'plan' }, afterPlan: NOTE };
const modeState = (current: string) => ({
  configOptions: [
    {
      id: 'mode',
      category: 'mode',
      type: 'select',
      currentValue: current,
      options: ['build', 'plan', 'mopilot-ask'].map((value) => ({ value, name: value })),
    },
  ],
});

test('the note goes only on the first prompt after plan, to the model alone, and only where the quirks name it', () => {
  const block = { type: 'text', text: NOTE, annotations: { audience: ['assistant'] } };
  assert.deepEqual(afterPlanBlock(quirks, 'plan', 'mopilot-ask'), block);
  assert.equal(afterPlanBlock(quirks, 'plan', 'plan'), null);
  assert.equal(afterPlanBlock(quirks, 'mopilot-ask', 'build'), null);
  assert.equal(afterPlanBlock(quirks, undefined, 'build'), null);
  assert.equal(afterPlanBlock(quirks, 'plan', null), null);
  assert.equal(afterPlanBlock({ ...quirks, afterPlan: undefined }, 'plan', 'build'), null);
  assert.equal(afterPlanBlock({ afterPlan: NOTE }, 'plan', 'build'), null);
  assert.equal(afterPlanBlock(null, 'plan', 'build'), null);
  assert.equal(afterPlanBlock({ plan: {}, afterPlan: NOTE }, 'plan', 'build'), null, 'a plan naming neither a mode nor a value is none');
  // a harness whose plan is a session mode names it as `mode`
  assert.deepEqual(afterPlanBlock({ plan: { mode: 'plan' }, afterPlan: NOTE }, 'plan', 'code'), block);
});

test('a chat is told once after leaving plan, and again after the next plan turn', () => {
  const chat: any = { harness: 'opencode', state: modeState('plan') };
  const host: any = { quirksOf: () => quirks };
  assert.equal(takeAfterPlan(host, chat), null);
  chat.state = modeState('mopilot-ask');
  assert.equal(takeAfterPlan(host, chat)?.text, NOTE);
  assert.equal(takeAfterPlan(host, chat), null);
  chat.state = modeState('plan');
  assert.equal(takeAfterPlan(host, chat), null);
  chat.state = modeState('build');
  assert.equal(takeAfterPlan(host, chat)?.text, NOTE);
});

test('sendPrompt puts the note ahead of the message blocks on the first prompt after plan only', async () => {
  const sent: any[] = [];
  const chat: any = { key: 'k', harness: 'opencode', sessionId: 's', state: modeState('plan'), promptMode: 'plan' };
  chat.state = modeState('mopilot-ask');
  chat.agent = { caps: {}, request: (m: string, p: any) => (sent.push([m, p]), new Promise(() => {})) };
  const host: any = {
    label: () => 'opencode',
    starting: new Map(),
    ensure: async () => chat,
    quirksOf: () => quirks,
    items: { append: () => {}, readAsync: async () => [] },
    emitEvent: () => {},
    now: () => 0,
    audioDispatch: {},
    assertChatCurrent: () => {},
  };
  await sendPrompt(host, 'k', { blocks: [{ type: 'text', text: 'write it' }] });
  assert.deepEqual(
    sent[0][1].prompt.map((b: any) => b.text),
    [NOTE, 'write it'],
  );
  chat.prompting = null;
  await sendPrompt(host, 'k', { blocks: [{ type: 'text', text: 'again' }] });
  assert.deepEqual(
    sent[1][1].prompt.map((b: any) => b.text),
    ['again'],
  );
});

test('a reopened session counts as last prompted in the mode its transcript ended on; a new chat does not', async () => {
  const host: any = { assertChatCurrent() {}, now: () => 0, items: { readAsync: async () => [], append() {} } };
  const reopened: any = { key: 'k', sessionId: 's', state: modeState('plan'), agent: { request: async () => ({}) } };
  await applySettings(host, reopened, null);
  assert.equal(reopened.promptMode, 'plan');
  const created: any = { key: 'k', sessionId: 's', state: modeState('build'), agent: { request: async () => ({}) } };
  await applySettings(host, created, {});
  assert.equal(created.promptMode, undefined);
});

test('opencode names the note and a plan it belongs to; validation refuses one without a plan or text', () => {
  const q = Q.quirks('opencode');
  assert.match(q.afterPlan, /no longer in read-only mode/);
  assert.deepEqual(Q.validate(q), []);
  assert.deepEqual(Q.validate({ ...q, afterPlan: '' }), ['afterPlan']);
  assert.deepEqual(Q.validate({ ...q, afterPlan: 3 }), ['afterPlan']);
  assert.deepEqual(Q.validate({ ...q, plan: undefined, afterPlan: NOTE }), ['afterPlan']);
});
