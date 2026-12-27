// The suggested next message: written for an ACP agent only when asked for every agent, only for the chat on screen, not
// for MoMo or a nearly used-up plan, and short (electron/app/nextSteps.cjs, session/promptSuggestions.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { attachNextSteps, suggestionFrom } = require('../electron/app/nextSteps.cjs');
const { completePromptSuggestion, awaitsSuggestion } = require('../electron/session/promptSuggestions.cjs');
const tick = () => new Promise((r) => setTimeout(r, 0));

function rig(over: any = {}) {
  const s: any = {
    activeTurn: null,
    turn: 'idle',
    queue: [],
    plan: null,
    pendingSwitch: null,
    runningElsewhere: false,
    promptSuggestion: null,
  };
  const hooks: any[] = [];
  const controller: any = {
    state: {
      has: () => true,
      get: () => s,
      patch: (_c: string, p: object) => Object.assign(s, p),
      localWriterToken: () => 'w',
      owns: () => true,
    },
    ref: () => ({ kind: over.kind ?? 'acp:kimi', key: 'k', id: 'n' }),
    isCurrentSource: () => true,
    acp: { chats: new Map([['k', { cwd: '/repo' }]]) },
    codex: null,
    set onFinished(f: any) {
      hooks.push(f);
    },
    get onFinished() {
      return hooks.at(-1);
    },
  };
  const asked: any[] = [];
  const o: any = { mode: 'all', screen: true, meta: {}, instances: [], reply: '"Run the tests"', ...over };
  attachNextSteps({
    live: {
      controller,
      chats: { records: new Map([['c', { meta: o.meta }]]) },
      identity: { instances: () => o.instances },
    },
    prefs: () => ({ nextStepSuggestions: o.mode }),
    windows: o.screen === null ? undefined : { chatInView: () => o.screen },
    write: async (_c: unknown, _id: string, prompt: string, opts: object) => {
      asked.push([prompt, opts]);
      if (o.meanwhile) s.promptSuggestion = o.meanwhile;
      if (o.fail) throw new Error('no');
      return o.reply;
    },
  });
  const finish = async (e: object = {}) => {
    completePromptSuggestion(controller, 'c', { id: 't', human: true }, true);
    controller.onFinished({ chatId: 'c', turnId: 't', completed: true, text: 'Done. I changed it.', ...e });
    await tick();
    await tick();
  };
  return { s, o, asked, controller, finish };
}

test('an ACP agent asked for every agent gets one written from the end of its reply', async () => {
  const r = rig();
  await r.finish();
  assert.equal(r.s.promptSuggestion, 'Run the tests');
  assert.match(r.asked[0][0], /at most 12 words[\s\S]*Done\. I changed it\./);
  assert.deepEqual(r.asked[0][1], { cwd: '/repo', small: 'only' });
  assert.equal(awaitsSuggestion(r.controller, 'c', 't'), true);
  assert.equal(awaitsSuggestion(r.controller, 'c', 'older'), false);
});

test('nothing is written where it is not wanted', async () => {
  const plan = { account: 'kimi', status: 'ok', billing: 'harness', active: true };
  for (const [name, over, e] of [
    ['built in only', { mode: undefined }],
    ['off', { mode: 'off' }],
    ['another harness', { kind: 'claude' }],
    ['not on screen', { screen: false }],
    ['no windows', { screen: null }],
    ['MoMo', { meta: { momo: 'bot' } }],
    ['out of usage', { instances: [{ ...plan, limited: true }] }],
    ['under ten percent', { instances: [{ ...plan, limited: false, left: 5, units: 1 }] }],
    ['stopped turn', {}, { completed: false }],
    ['no reply', {}, { text: '' }],
  ] as any[]) {
    const r = rig(over);
    await r.finish(e);
    assert.equal(r.asked.length, 0, name);
  }
});

test("the agent's own suggestion stays, and a failed or unusable answer shows nothing", async () => {
  for (const [over, shown] of [
    [{ meanwhile: 'Its own' }, 'Its own'],
    [{ fail: true }, null],
    [{ reply: null }, null],
  ] as any[]) {
    const r = rig(over);
    await r.finish();
    assert.equal(r.s.promptSuggestion, shown);
  }
});

test('Off silences what an agent brings itself', async () => {
  const r = rig({ mode: 'off' });
  const { receivePromptSuggestion } = require('../electron/session/promptSuggestions.cjs');
  completePromptSuggestion(r.controller, 'c', { id: 't', human: true }, true);
  receivePromptSuggestion(r.controller, 'c', { kind: 'acp', key: 'k' }, 'Native', 't');
  assert.equal(r.s.promptSuggestion, null);
});

test('a suggestion is one short line; Chinese counts by character', () => {
  assert.equal(suggestionFrom(' \u201cShip it\u201d '), 'Ship it');
  assert.equal(suggestionFrom(''), null);
  assert.equal(suggestionFrom(null), null);
  assert.equal(suggestionFrom('one\ntwo'), null);
  assert.equal(suggestionFrom('a b c d e f g h i j k l m'), null);
  assert.equal(suggestionFrom('\u8dd1'.repeat(12)), '\u8dd1'.repeat(12));
  assert.equal(suggestionFrom('\u8dd1'.repeat(13)), null);
  assert.equal(suggestionFrom('x'.repeat(121)), null);
});

test("only a suggestion asks an ACP agent for a small model; the dictation cleanup keeps the agent's own", async () => {
  const { writeText } = require('../electron/app/writeText.cjs');
  const only: unknown[] = [];
  const controller = {
    ref: () => ({ kind: 'acp:opencode', key: 'k' }),
    acp: {
      chats: new Map([['k', { agent: {}, cwd: '/repo', harness: 'opencode' }]]),
      quirksOf: () => undefined,
      titleSessions: { write: async (...a: unknown[]) => (only.push(a[6]), 'go on') },
    },
  };
  assert.equal(await writeText(controller, 'c', 'p', { small: true, start: true }), 'go on');
  assert.equal(await writeText(controller, 'c', 'p', { small: 'only' }), 'go on');
  assert.deepEqual(only, [false, true]);
});
