// src/store/chats.ts suggestOtherHarness: a chat at its usage limit is noted once and opens the harness picker (or
// Settings when no other harness is available) instead of guessing a single fallback harness.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, impl, resetAll, flush } from './support/store-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, resetState } = await loadStore();
const st = () => S.useStore.getState();
const set = S.useStore.setState;
const { noteOwner } = await import('../src/harness/ownership.ts');
const { ALREADY_ENDED, ALREADY_SWITCHED } = await import('../src/store/liveAction.ts');
noteOwner('cl', 'claude');

async function withMockDocument<T>(
  mounted: string[],
  fn: (events: { chatId: string; event: CustomEvent }[], setMounted: (ids: string[]) => void) => Promise<T> | T,
): Promise<T> {
  const events: { chatId: string; event: CustomEvent }[] = [];
  let current = [...mounted];
  const g = globalThis as any;
  const had = g.document;
  g.document = {
    activeElement: null,
    querySelector: () => null,
    querySelectorAll: () =>
      current.map((chatId) => ({
        getAttribute: (name: string) => (name === 'data-composer-chat' ? chatId : null),
        dispatchEvent: (event: CustomEvent) => events.push({ chatId, event }),
      })),
  };
  try {
    return await fn(events, (ids) => {
      current = [...ids];
    });
  } finally {
    g.document = had;
  }
}

beforeEach(() => {
  resetState();
  resetAll();
});

test('default and legacy reset preferences never announce an automatic harness switch', () => {
  assert.equal(st().prefs.autoContinueOnLimit, true);
  assert.equal(st().prefs.autoSwitchHarnessOnLimit, false);
  for (const from of ['codex', 'claude', 'acp'] as const) {
    for (const resume of [false, true]) {
      const chatId = from === 'acp' ? 'acp:kimi:legacy' : from === 'claude' ? 'cl' : 'a';
      set({
        prefs: { ...st().prefs, autoContinueOnLimit: resume, autoSwitchHarnessOnLimit: undefined as any },
        toasts: [],
        runtime: { [chatId]: { turns: [{ id: 'legacy', items: [] }] } as any },
        conn: 'ready',
        models: [{ model: 'gpt-x', displayName: 'GPT X' }] as any,
        claude: { status: { state: 'ready' } as any, models: [{ id: 'son', label: 'Sonnet', isDefault: true }] as any },
      });
      S.suggestOtherHarness(chatId, from);
      assert.equal(st().toasts.length, 1, `${from}: the manual continuation stays available`);
      assert.doesNotMatch(st().runtime[chatId].turns[0].items[0].text, /Continuing on/);
      assert.equal(callsOf('session.patch').length, 0);
    }
  }
});

test('a translator-owned limit note retains the recovery toast without appending a second generic note', () => {
  set({ runtime: { cl: { turns: [{ id: 't', items: [] }] } as any } });
  S.suggestOtherHarness('cl', 'claude', false);
  assert.deepEqual(st().runtime.cl.turns[0].items, []);
  assert.equal(st().toasts.length, 1);
  assert.equal(st().toasts[0].action!.label, 'Harness settings');
});

test('suggestOtherHarness notes the limit once and opens the harness picker when another harness is ready', async () => {
  await withMockDocument(['a', 'cl'], async (events, setMounted) => {
    set({
      runtime: { a: { turns: [{ id: 't', items: [] }] } as any },
      claude: {
        status: { state: 'ready' } as any,
        models: [
          { id: 'opus', label: 'Opus', isDefault: false },
          { id: 'son', label: 'Sonnet', isDefault: true },
        ] as any,
      },
    });
    S.suggestOtherHarness('a', 'codex');
    S.suggestOtherHarness('a', 'codex');
    assert.equal(st().runtime.a.turns[0].items.filter((i: any) => i.kind === 'limit').length, 1);
    assert.match(st().runtime.a.turns[0].items[0].id, /^limit-[0-9a-f-]{36}$/);
    const t = st().toasts[0];
    assert.equal(t.action!.label, 'Switch harness');
    t.action!.run();
    await flush();
    assert.equal(callsOf('session.patch').length, 0, 'never silently stages a switch to a guessed harness');
    assert.equal(events.length, 1);
    assert.equal(events[0].chatId, 'a');
    assert.equal(events[0].event.type, 'open-model-picker');
    assert.deepEqual(events[0].event.detail, { harness: true });

    // unmounted chat (e.g. background toast while viewing another chat): never touches the other chat, navigates first then opens its picker
    setMounted(['other']);
    t.action!.run();
    await flush();
    await flush();
    assert.equal(events.length, 1, 'must not open another chat’s composer');
    assert.deepEqual(st().route, { name: 'thread', id: 'a' });
    setMounted(['a']);
    mock.timers.tick(0);
    assert.equal(events.length, 2);
    assert.equal(events[1].chatId, 'a');
    assert.deepEqual(events[1].event.detail, { harness: true });

    // Claude chat with an admitted basic harness (even when Codex is unavailable) offers Switch harness without claiming auto-switch
    setMounted(['cl']);
    set({
      toasts: [],
      conn: 'error',
      models: [],
      basicHarnesses: [{ id: 'antigravity', label: 'Antigravity', state: 'admitted' } as any],
    });
    S.suggestOtherHarness('cl', 'claude');
    assert.equal(st().toasts[0].action!.label, 'Switch harness');
    assert.equal(S.limitNoteWay('cl').canAutoSwitch, undefined, 'basic harnesses are not automatic switch targets');
    st().toasts[0].action!.run();
    assert.equal(events.length, 3);
    assert.equal(events[2].chatId, 'cl');
    assert.deepEqual(events[2].event.detail, { harness: true });

    // no other harness available: opens Harness settings
    set({ toasts: [], conn: 'error', models: [], basicHarnesses: [] });
    S.suggestOtherHarness('cl', 'claude');
    assert.equal(st().toasts[0].action!.label, 'Harness settings');
    set({ toasts: [], conn: 'ready', models: [] });
    S.suggestOtherHarness('cl', 'claude');
    assert.equal(st().toasts[0].action!.label, 'Harness settings');
    st().toasts[0].action!.run();
    await flush();
    await flush();
    assert.deepEqual([st().route.name, (st().route as any).section], ['settings', 'harnesses']);
    assert.match(S.limitNoteAction('a').label, /^(Switch harness|Harness settings)$/);
  });
});

test('the limit toast reads its chat at the click: one that switched since says so and does nothing (#1988)', async () => {
  await withMockDocument(['a', 'acp:opencode:1'], async (events) => {
    set({
      runtime: { a: { turns: [{ id: 't', items: [] }] } as any },
      claude: { status: { state: 'ready' } as any, models: [{ id: 'son', label: 'Sonnet', isDefault: true }] as any },
    });
    S.suggestOtherHarness('a', 'codex');
    const t = st().toasts[0];
    assert.equal(t.action!.label, 'Switch harness');
    // the chat moved to Claude Code before the click
    set({
      segments: {
        a: [
          { nativeId: 'a', harness: 'codex', start: 0, count: 1 },
          { nativeId: 'claude:a', harness: 'claude', start: 1 },
        ] as any,
      },
    });
    t.action!.run();
    await flush();
    assert.equal(events.length, 0);
    assert.equal(st().toasts.at(-1)!.text, ALREADY_SWITCHED);
    // back on Codex, the click opens the harness picker
    set({
      segments: {},
      claude: { status: { state: 'ready' } as any, models: [{ id: 'opus', label: 'Opus', isDefault: true }] as any },
    });
    t.action!.run();
    await flush();
    assert.equal(events.length, 1);
    assert.equal(events[0].event.type, 'open-model-picker');
    assert.deepEqual(events[0].event.detail, { harness: true });
    // the way the button named is gone (no other harness can run now): the click does nothing else and says so
    set({ claude: { status: { state: 'missing' } as any, models: [] }, basicHarnesses: [] });
    t.action!.run();
    await flush();
    assert.equal(events.length, 1);
    assert.notEqual((st().route as any).section, 'harnesses');
    assert.equal(st().toasts.at(-1)!.text, ALREADY_ENDED);

    // ACP → ACP switch is also detected as already switched
    set({
      toasts: [],
      runtime: { 'acp:opencode:1': { turns: [{ id: 't', items: [] }] } as any },
      basicHarnesses: [
        { id: 'opencode', label: 'OpenCode', state: 'admitted' } as any,
        { id: 'antigravity', label: 'Antigravity', state: 'admitted' } as any,
      ],
    });
    S.suggestOtherHarness('acp:opencode:1', 'acp');
    const acpToast = st().toasts[0];
    assert.equal(acpToast.action!.label, 'Switch harness');
    set({
      segments: {
        'acp:opencode:1': [
          { nativeId: 'acp:opencode:1', harness: 'acp:opencode', start: 0, count: 1 },
          { nativeId: 'acp:antigravity:1', harness: 'acp:antigravity', start: 1 },
        ] as any,
      },
    });
    acpToast.action!.run();
    await flush();
    assert.equal(events.length, 1);
    assert.equal(st().toasts.at(-1)!.text, ALREADY_SWITCHED);
  });
});

test("a basic harness's chat at its limit opens the harness picker when another harness can run, else Settings", async () => {
  impl['acp.acpLabelOf'] = () => 'OpenCode';
  await withMockDocument(['acp:opencode:1'], async (events) => {
    set({
      toasts: [],
      conn: 'error',
      runtime: { 'acp:opencode:1': { turns: [{ id: 't', items: [] }] } as any },
      claude: { status: { state: 'ready' } as any, models: [{ id: 'son', label: 'Sonnet', isDefault: true }] as any },
    });
    S.suggestOtherHarness('acp:opencode:1', 'acp');
    S.suggestOtherHarness('acp:opencode:1', 'acp');
    const items = st().runtime['acp:opencode:1'].turns[0].items as any[];
    assert.deepEqual(
      items.map((i) => [i.kind, i.text]),
      [['limit', 'OpenCode limit reached. Switch harness to continue in this chat.']],
    );
    const t = st().toasts[0];
    assert.equal(t.action!.label, 'Switch harness');
    t.action!.run();
    await flush();
    assert.equal(events.length, 1);
    assert.deepEqual(events[0].event.detail, { harness: true });
    assert.equal(callsOf('session.patch').length, 0);
    assert.deepEqual(callsOf('switch.newChatWithSummary'), []);

    // another admitted basic harness (not itself) also makes Switch harness available
    set({
      toasts: [],
      conn: 'error',
      claude: { status: { state: 'missing' } as any, models: [] },
      basicHarnesses: [
        { id: 'opencode', label: 'OpenCode', state: 'admitted' } as any,
        { id: 'antigravity', label: 'Antigravity', state: 'admitted' } as any,
      ],
    });
    S.suggestOtherHarness('acp:opencode:2', 'acp');
    assert.equal(st().toasts[0].action!.label, 'Switch harness');
    assert.equal(S.limitNoteWay('acp:opencode:2').canAutoSwitch, undefined);

    // only itself admitted and nothing first-tier can run: Settings, where another harness is set up
    set({
      toasts: [],
      basicHarnesses: [{ id: 'opencode', label: 'OpenCode', state: 'admitted' } as any],
    });
    S.suggestOtherHarness('acp:opencode:2', 'acp');
    assert.equal(
      st().toasts[0].text,
      'OpenCode limit reached. Set up another harness in Settings to continue in this chat, or try again when the limit resets.',
    );
    assert.equal(st().toasts[0].action!.label, 'Harness settings');
    st().toasts[0].action!.run();
    await flush();
    await flush();
    assert.equal((st().route as any).section, 'harnesses');
  });
  delete impl['acp.acpLabelOf'];
});

test('switching enabled suppresses the extra toast only when another first-tier harness can auto-switch', () => {
  set({
    prefs: { ...st().prefs, autoContinueOnLimit: false, autoSwitchHarnessOnLimit: true },
    runtime: { a: { turns: [{ id: 't', items: [] }] } as any },
    claude: { status: { state: 'ready' } as any, models: [{ id: 'son', label: 'Sonnet', isDefault: true }] as any },
  });
  S.suggestOtherHarness('a', 'codex');
  S.suggestOtherHarness('a', 'codex');
  assert.equal(st().toasts.length, 0);
  const notes = st().runtime.a.turns[0].items.filter((i: any) => i.kind === 'limit');
  assert.deepEqual(
    notes.map((i: any) => i.text),
    ['Codex limit reached. Switch harness to continue in this chat.'],
  );
  // no renderer state decides it: nothing was sent from here
  assert.equal(callsOf('session.patch').length, 0);
});

test('a Global Auto chat has no extra toast with switching off, since main switches it; Harness Auto keeps the toast', () => {
  set({
    prefs: { ...st().prefs, autoContinueOnLimit: false, autoSwitchHarnessOnLimit: false },
    chatConfig: { g: { autoRoute: 'global' }, h: { autoRoute: 'harness' } } as any,
    runtime: { g: { turns: [{ id: 't', items: [] }] }, h: { turns: [{ id: 't', items: [] }] } } as any,
    claude: { status: { state: 'ready' } as any, models: [{ id: 'son', label: 'Sonnet', isDefault: true }] as any },
    toasts: [],
  });
  S.suggestOtherHarness('g', 'codex');
  S.suggestOtherHarness('g', 'codex');
  assert.equal(st().toasts.length, 0);
  assert.match(st().runtime.g.turns[0].items[0].text, /Switch harness to continue/, 'the note keeps its manual way');
  S.suggestOtherHarness('h', 'codex');
  assert.equal(st().toasts.length, 1, 'Harness Auto follows the preference');
});

test('with it on, a limit main does not continue still has its toast: a pause, or no first-tier harness to go on with', () => {
  set({
    prefs: { ...st().prefs, autoContinueOnLimit: false, autoSwitchHarnessOnLimit: true },
    runtime: { a: { turns: [{ id: 't', items: [] }] } as any },
    claude: { status: { state: 'ready' } as any, models: [{ id: 'son', label: 'Sonnet', isDefault: true }] as any },
  });
  S.suggestOtherHarness('a', 'codex', true, true);
  assert.equal(st().toasts.length, 1, 'a rate-limit pause has no end of quota to switch for');
  assert.match(st().runtime.a.turns[0].items[0].text, /Switch harness to continue/);
  set({
    toasts: [],
    claude: { status: { state: 'missing' } as any, models: [] },
    basicHarnesses: [{ id: 'antigravity', label: 'Antigravity', state: 'admitted' } as any],
  });
  S.suggestOtherHarness('b', 'codex');
  assert.equal(st().toasts.length, 1, 'only a basic harness is available, so main will not auto-switch');
});

test('a MoMo chat at its limit is offered its brain chip, never a switch: only MoMo’s brain moves it (on every family)', async () => {
  await withMockDocument(['mc', 'cl', 'acp:opencode:9'], async (events, setMounted) => {
    for (const [chatId, family] of [
      ['mc', 'codex'],
      ['cl', 'claude'],
      ['acp:opencode:9', 'acp'],
    ] as const) {
      set({ momoChats: { [chatId]: 'main' }, toasts: [], runtime: { [chatId]: { turns: [{ id: 't', items: [] }] } as any } });
      S.suggestOtherHarness(chatId, family);
      const note = st().runtime[chatId].turns[0].items.find((i: any) => i.kind === 'limit');
      assert.match(note.text, / limit reached\. Change MoMo's brain to continue\.$/, family);
      const t = st().toasts[0];
      assert.equal(t.action!.label, 'Change brain');
      t.action!.run();
      assert.equal(S.limitNoteAction(chatId).label, 'Change brain');
    }
    assert.deepEqual(
      events.map((e) => e.event.type),
      ['open-model-picker', 'open-model-picker', 'open-model-picker'],
    );
    // unmounted MoMo chat navigates to MoMo chat before opening the brain chip
    setMounted([]);
    st().toasts[0].action!.run();
    await flush();
    await flush();
    assert.deepEqual(st().route, { name: 'momo', tab: 'chat', chatId: 'acp:opencode:9' });
    setMounted(['acp:opencode:9']);
    mock.timers.tick(0);
    assert.equal(events.length, 4);
    assert.equal(callsOf('session.patch').length, 0, 'no window switch');
  });
});

test('a harness that said when its quota resets reads "Out of quota until ...", with Upgrade and Switch account beside the way on', async () => {
  const chatId = 'acp:antigravity:q1';
  set({ toasts: [], runtime: { [chatId]: { turns: [{ id: 't', items: [] }] } as any } });
  S.suggestOtherHarness(chatId, 'acp', true, false, {
    resetsAt: Date.now() + 3_600_000,
    upgradeUri: 'https://antigravity.google/g1-upgrade',
  });
  const note = st().runtime[chatId].turns[0].items.find((i: any) => i.kind === 'limit');
  assert.match(note.text, /^Out of quota until .+\.$/);
  assert.deepEqual(
    S.limitNoteExtras(chatId).map((x: any) => x.label),
    ['Upgrade', 'Switch account'],
  );
  assert.notEqual(S.limitNoteAction(chatId).label, 'Switch harness', 'the way on is named for what it does');
  // a later limit with no detail goes back to the plain note and has no extras
  S.suggestOtherHarness(chatId, 'acp');
  assert.deepEqual(S.limitNoteExtras(chatId), []);
});

test("a harness's own quota detail rewrites the note, offers Upgrade only with an https page, and renames Switch harness", async () => {
  const { noteLimitDetail, clearLimitDetail } = await import('../src/harness/limitDetail.ts');
  set({ models: [], claude: { status: { state: 'ready' } as any, models: [] } });
  noteLimitDetail('cl', { resetsAt: null });
  const bare = S.limitNoteWay('cl');
  assert.equal(bare.text, 'Out of quota.');
  assert.deepEqual(
    bare.extra!.map((x) => x.label),
    ['Switch account'],
  );
  bare.extra![0].run();
  noteLimitDetail('cl', { resetsAt: null, upgradeUri: 'https://upgrade.example/plan' });
  const way = S.limitNoteWay('cl');
  assert.deepEqual(
    way.extra!.map((x) => x.label),
    ['Upgrade', 'Switch account'],
  );
  way.extra![0].run();
  await flush();
  assert.deepEqual(callsOf('shell.openExternal')[0], ['https://upgrade.example/plan']);
  impl['shell.openExternal'] = () => Promise.reject(new Error('no'));
  way.extra![0].run();
  await flush();
  set({ conn: 'error', models: [], basicHarnesses: [{ id: 'antigravity', label: 'Antigravity', state: 'admitted' } as any] });
  assert.equal(S.limitNoteWay('cl').action.label, 'Continue on another harness');
  clearLimitDetail('cl');
  assert.equal(S.limitNoteWay('cl').action.label, 'Switch harness');
});
