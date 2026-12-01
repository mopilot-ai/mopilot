// Real ACP host/session lifecycle and ChatController routing for in-place switches, without an app window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choose, message, setup } from './support/acp-switch-world.ts';
import { deferred, tick } from './support/async-scenarios.ts';

for (const explicit of [false, true]) {
  test(`session/load keeps replayed options when response fields are ${explicit ? 'explicit' : 'absent'}`, async (t) => {
    const s = setup(t, { load: true, replaySettings: true, responseSettings: explicit });
    const key = 'acp:opencode:replay-options';
    s.state.get(key);
    s.items.append(key, { t: 'session', sessionId: 'loaded-native', cwd: '/repo' });
    const chat = await s.host.ensure(key, { cwd: '/repo' });
    assert.equal(chat.state.configOptions[0].currentValue, explicit ? 'response-choice' : 'native-choice');
    assert.equal(chat.state.modes.currentModeId, 'ask');
    assert.equal(s.state.get(key).acp.configOptions[0].currentValue, explicit ? 'response-choice' : 'native-choice');
    assert.equal((await s.items.readAsync(key)).filter((r: any) => r.t === 'user').length, 0);
  });
}

for (const explicit of [false, true]) {
  test(`a failed load retires partial session state before replacement (${explicit ? 'new options' : 'optional fields absent'})`, async (t) => {
    const s = setup(t, {
      load: true,
      partialLoadFailure: true,
      newSession: async () => ({
        sessionId: 'old-native',
        ...(explicit ? { configOptions: [{ id: 'model', currentValue: 'new-model' }] } : {}),
      }),
    });
    const key = 'acp:opencode:failed-replay';
    s.state.get(key);
    s.items.append(key, { t: 'session', sessionId: 'old-native', cwd: '/repo' });
    const chat = await s.host.ensure(key, { cwd: '/repo' });
    assert.deepEqual(chat.state.configOptions, explicit ? [{ id: 'model', currentValue: 'new-model' }] : null);
    const session = s.events.findLast((e) => e.kind === 'session');
    assert.equal(session.fresh, true, 'session/new is new even if the agent reused an id');
    assert.equal(s.state.get(key).acp.commands, null);
    assert.equal(s.state.get(key).acp.usage, null);
  });
}

test('a real ACP session starts under the stable chat, gets its handoff and owns the current settings without a window', async (t) => {
  const s = setup(t);
  choose(s.state, 'chat', 'acp:opencode');
  const result = await s.controller.send('chat', message('first'), null, true);
  assert.equal(result.action, 'started');
  const ref = s.controller.ref('chat');
  assert.equal(ref.kind, 'acp:opencode');
  assert.equal(s.controller.chatOf(ref.key), 'chat');
  assert.equal(s.chats.records.size, 1);
  const prompt = s.sp.procs[0].received.find((m: any) => m.method === 'session/prompt');
  assert.match(prompt.params.prompt[0].text, /sage-handoff/);
  assert.equal(s.state.get('chat').acp.modes.currentModeId, 'ask');
  assert.equal(s.events.find((e) => e.kind === 'turnStarting').note.kind, 'switch');
});

const MODEL_OPTION = {
  id: 'model',
  name: 'Model',
  category: 'model',
  type: 'select',
  currentValue: 'p/a',
  options: [
    { value: 'p/a', name: 'A' },
    { value: 'p/b', name: 'B' },
  ],
};

test('the model picked with a switch is set on the session it opens before the first prompt, and recorded so a reopen keeps it', async (t) => {
  const s = setup(t, { newSession: async () => ({ sessionId: 'native-model', configOptions: [MODEL_OPTION] }) });
  s.state.patch('chat', {
    pendingSwitch: { harness: 'acp:opencode', model: '', modelLabel: 'B', mode: 'auto', config: { model: 'p/b' } },
  });
  const result = await s.controller.send('chat', message('first'), null, true);
  assert.equal(result.action, 'started');
  const sentToAgent = s.sp.procs[0].received.map((m: any) => m.method).filter(Boolean);
  const set = s.sp.procs[0].received.find((m: any) => m.method === 'session/set_config_option');
  assert.deepEqual(set.params, { sessionId: 'native-model', configId: 'model', value: 'p/b' });
  assert.ok(sentToAgent.indexOf('session/set_config_option') < sentToAgent.indexOf('session/prompt'), 'before the first prompt');
  const key = s.controller.ref('chat').key;
  assert.ok((await s.items.readAsync(key)).some((r: any) => r.t === 'config' && r.configId === 'model' && r.value === 'p/b'));
  assert.equal(s.state.get('chat').acp.configOptions[0].currentValue, 'p/b');
  assert.ok(!s.events.some((e) => e.kind === 'toast' && e.level === 'error'));
});

test('a model the agent refuses with the switch is said, and the switch still goes ahead on its own model', async (t) => {
  const s = setup(t, {
    newSession: async () => ({ sessionId: 'native-refuses', configOptions: [MODEL_OPTION] }),
    setConfig: () => {
      throw new Error('unknown model');
    },
  });
  s.state.patch('chat', {
    pendingSwitch: { harness: 'acp:opencode', model: '', modelLabel: 'Gone', mode: 'auto', config: { model: 'p/gone' } },
  });
  const result = await s.controller.send('chat', message('first'), null, true);
  assert.equal(result.action, 'started');
  assert.equal(s.controller.ref('chat').kind, 'acp:opencode');
  const toast = s.events.find((e) => e.kind === 'toast' && e.level === 'error');
  // a value its options don't name is said as it is
  assert.equal(toast.text, "opencode didn't take p/gone; it keeps its own");
  // a first-tier target takes no basic config: the switch goes ahead without it
  const away = await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto', config: { model: 'p/b' } });
  assert.equal(away.ready, true);
  assert.equal(s.controller.ref('chat').kind, 'claude');
  const sets = () => s.sp.procs[0].received.filter((m: any) => m.method === 'session/set_config_option');
  assert.equal(sets().length, 1);
  // a switch back resumes that session and sets the model picked on it too; a refusal names the model as the agent lists it
  const back = await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto', config: { model: 'p/b' } });
  assert.equal(back.ready, true);
  assert.deepEqual(sets().at(-1).params, { sessionId: 'native-refuses', configId: 'model', value: 'p/b' });
  assert.equal(s.events.findLast((e) => e.kind === 'toast' && e.level === 'error').text, "opencode didn't take B; it keeps its own");
});

for (const reopen of [false, true]) {
  test(`a replacement whose segment write failed still needs full context on retry (${reopen ? 'after reload' : 'while live'})`, async (t) => {
    const s = setup(t, { load: true, failLoad: true });
    const chat = 'acp:opencode:old';
    s.items.append(chat, { t: 'session', sessionId: 'old-native', cwd: '/repo' });
    s.items.append(chat, {
      t: 'user',
      at: 1,
      turnId: 'old-turn',
      user: { id: 'u', content: [{ type: 'text', text: 'original context' }] },
    });
    s.items.append(chat, { t: 'end', at: 2, turnId: 'old-turn', stopReason: 'end_turn' });
    await s.runner.perform(chat, { harness: 'claude', model: '', mode: 'auto' });
    const commit = s.chats.commit.bind(s.chats);
    s.chats.commit = () => false;
    const back = { harness: 'acp:opencode', model: '', mode: 'auto' };
    assert.equal((await s.runner.perform(chat, back)).ready, false);
    s.chats.commit = commit;
    if (reopen) {
      s.host.close(chat);
      await s.items.drain();
      s.chats.load();
      s.controller.invalidate();
    }
    const result = await s.runner.perform(chat, back);
    assert.equal(result.ready, true);
    assert.equal(s.chats.record(chat).segments.at(-1).handoff.mode, 'auto');
    assert.match(result.prefix, /original context/);
  });
}

for (const o of [{ load: true }, { load: true, failLoad: true }, { load: false }]) {
  test(`reopen through the real host: ${JSON.stringify(o)}`, async (t) => {
    const s = setup(t, o);
    const chat = 'acp:opencode:old';
    s.items.append(chat, { t: 'session', sessionId: 'old-native', cwd: '/repo' });
    s.items.append(chat, {
      t: 'user',
      at: 1,
      turnId: 'old-turn',
      user: { id: 'old-user', content: [{ type: 'text', text: 'remember original' }] },
    });
    s.items.append(chat, { t: 'end', at: 2, turnId: 'old-turn', stopReason: 'end_turn' });
    assert.equal((await s.runner.perform(chat, { harness: 'claude', model: '', modelLabel: '', mode: 'auto' })).ready, true);
    // Another ACP's settings may have been displayed before the return; none may leak into the resumed session.
    s.state.patch(chat, {
      plan: true,
      acp: { commands: [{ name: 'wrong-owner' }], usage: { used: 999 }, modes: null, configOptions: null },
    });
    const r = await s.runner.perform(chat, { harness: 'acp:opencode', model: '', modelLabel: '', mode: 'auto' });
    assert.equal(r.ready, true);
    assert.equal(s.controller.ref(chat).key, chat);
    assert.equal(s.chats.record(chat).segments.at(-1).handoff.mode, o.load && !o.failLoad ? 'delta' : 'auto');
    if (!o.load || o.failLoad) assert.match(r.prefix, /remember original/);
    assert.equal(s.state.get(chat).acp.usage, null);
    assert.equal(s.state.get(chat).plan, false);
    assert.deepEqual(s.state.get(chat).acp.commands, o.load && !o.failLoad ? [{ name: 'restored' }] : null);
  });
}

test('Stop during ACP session/new keeps input queued with prepared handoff, then a successful retry dispatches it once', async (t) => {
  const opening = deferred();
  const s = setup(t, { newSession: () => opening.promise });
  choose(s.state, 'chat', 'acp:opencode');
  const start = s.controller.send('chat', message('held'), null, true);
  while (!s.sp.procs.some((p: any) => p.received.some((m: any) => m.method === 'session/new'))) await tick();
  await s.controller.stopChat('chat');
  opening.resolve({ sessionId: 'prepared-native' });
  await start;
  assert.equal(s.sp.procs[0].received.filter((m: any) => m.method === 'session/prompt').length, 0);
  const queued = s.state.get('chat').queue;
  assert.equal(queued.length, 1);
  assert.match(queued[0].opts.prefix, /sage-handoff/);
  s.state.patch('chat', { queue: [], turn: 'idle' });
  await s.controller.send('chat', queued[0], null, true);
  assert.equal(s.sp.procs[0].received.filter((m: any) => m.method === 'session/prompt').length, 1);
});

for (const chat of ['chat', 'claude:source']) {
  test(`saved first-tier permission does not become an inherited cap when ${chat} switches to a mode-less ACP`, async (t) => {
    const s = setup(t, { newSession: async () => ({ sessionId: 'native-with-no-modes' }) });
    s.chats.patchMeta(chat, { config: { permission: 'default' } });
    choose(s.state, chat, 'acp:opencode');
    const result = await s.controller.send(chat, message('first-native'), null, true);
    assert.equal(result.action, 'started');
    assert.ok(s.sp.procs[0].received.some((m: any) => m.method === 'session/prompt'));
    assert.equal(s.chats.record(chat).meta.config.permission, 'default', 'returning first-tier settings remain saved');
  });
}

test('a linked child retains its inherited cap when switching to a fresh ACP without permission controls', async (t) => {
  const s = setup(t, { linked: true, newSession: async () => ({ sessionId: 'no-controls' }) });
  s.chats.patchMeta('child', { config: { permission: 'read-only' } });
  choose(s.state, 'child', 'acp:opencode');
  const result = await s.controller.send('child', message('bounded'), null, true);
  assert.equal(result.action, 'queued');
  assert.match(s.events.findLast((e: any) => e.kind === 'turnFailed').error, /cannot inherit the parent permission safely/);
  assert.equal(s.sp.procs[0].received.filter((m: any) => m.method === 'session/prompt').length, 0);
  assert.equal(s.state.get('child').queue[0].text, 'message bounded');
});

test('a linked child can switch to an ACP whose native permission satisfies its inherited cap', async (t) => {
  const s = setup(t, { linked: true });
  s.chats.patchMeta('child', { config: { permission: 'default' } });
  choose(s.state, 'child', 'acp:opencode');
  const result = await s.controller.send('child', message('bounded'), null, true);
  assert.equal(result.action, 'started');
  assert.ok(s.sp.procs[0].received.some((m: any) => m.method === 'session/prompt'));
});

test('a linked child reapplies its cap after switch-back replaces the prior native generation', async (t) => {
  let generation = 0;
  const s = setup(t, {
    linked: true,
    load: true,
    failLoad: true,
    anchors: { ask: 'readOnly', full: 'full' },
    newSession: async () => ({
      sessionId: ++generation === 1 ? 'old-native' : 'replacement',
      modes: {
        currentModeId: generation === 1 ? 'ask' : 'full',
        availableModes: [
          { id: 'ask', name: 'Read' },
          { id: 'full', name: 'Full' },
        ],
      },
    }),
  });
  const chat = 'acp:opencode:old';
  s.chats.patchMeta(chat, { config: { permission: 'read-only' } });
  assert.equal((await s.controller.send(chat, message('old'), null, true)).action, 'started');
  while (s.state.get(chat).turn !== 'idle') await tick();
  assert.equal(
    (await s.items.readAsync(chat)).some((r: any) => r.t === 'mode'),
    false,
    'the original native default already satisfied the cap',
  );
  await s.runner.perform(chat, { harness: 'claude', model: '', mode: 'auto' });
  s.host.close(chat);
  await s.items.drain();
  choose(s.state, chat, 'acp:opencode');
  assert.equal((await s.controller.send(chat, message('replacement'), null, true)).action, 'started');
  assert.equal(s.host.chats.get(chat).state.modes.currentModeId, 'ask');
  const changes = s.sp.procs.flatMap((p: any) => p.received).filter((m: any) => m.method === 'session/set_mode');
  assert.deepEqual(
    changes.map((m: any) => m.params),
    [{ sessionId: 'replacement', modeId: 'ask' }],
  );
  while (s.state.get(chat).turn !== 'idle') await tick();
  await s.host.setMode(chat, 'full');
  assert.equal((await s.controller.send(chat, message('user-choice'), null, true)).action, 'started');
  assert.equal(s.host.chats.get(chat).state.modes.currentModeId, 'full', 'a current-generation user choice remains authoritative');
});

test('returning to an original ACP without native input does not inherit a later first-tier permission', async (t) => {
  const s = setup(t, { newSession: async () => ({ sessionId: 'mode-less' }) });
  const chat = 'acp:opencode:empty';
  assert.equal((await s.runner.perform(chat, { harness: 'codex', model: 'model', mode: 'auto' })).ready, true);
  s.chats.patchMeta(chat, { config: { permission: 'default' } });
  choose(s.state, chat, 'acp:opencode');
  const result = await s.controller.send(chat, message('recovered'), null, true);
  assert.equal(result.action, 'started');
  assert.ok(s.sp.procs[0].received.some((m: any) => m.method === 'session/prompt'));
});

const FULL_MODES = {
  currentModeId: 'default',
  availableModes: [
    { id: 'default', name: 'Default' },
    { id: 'auto', name: 'Auto' },
  ],
};
const FULL_ANCHORS = { default: 'ask', auto: 'full' };

test('a chat in a basic harness mode anchored full keeps Full access through a switch to Claude and back', async (t) => {
  const s = setup(t, { modes: FULL_MODES, anchors: FULL_ANCHORS });
  choose(s.state, 'chat', 'acp:opencode');
  await s.controller.send('chat', message('first'), null, true);
  const key = s.controller.ref('chat').key;
  await s.host.setMode(key, 'auto');
  assert.equal(s.host.chats.get(key).state.modes.currentModeId, 'auto');
  // away: the chat's permission is Full access on the target
  const away = await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  assert.equal(away.ready, true);
  assert.equal(s.chats.record('chat').meta.config.permission, 'full-access');
  // back: the session resumes on its full mode
  const back = await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(back.ready, true);
  assert.equal(s.host.chats.get(key).state.modes.currentModeId, 'auto');
  assert.ok(!s.events.some((e) => e.kind === 'toast' && e.level === 'error'));
});

test('a Claude chat in Full access lands in the basic harness mode anchored full; one that is not stays where its session starts', async (t) => {
  const s = setup(t, { modes: FULL_MODES, anchors: FULL_ANCHORS });
  await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await s.chats.patchMeta('chat', { config: { permission: 'full-access' } });
  await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  const key = s.controller.ref('chat').key;
  assert.equal(s.host.chats.get(key).state.modes.currentModeId, 'auto');
  assert.ok((await s.items.readAsync(key)).some((r: any) => r.t === 'mode' && r.modeId === 'auto'));
  // away from Full access and back with a stricter permission: nothing is raised
  await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await s.chats.patchMeta('chat', { config: { permission: 'default' } });
  await s.host.setMode(key, 'default');
  await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' });
  assert.equal(s.host.chats.get(key).state.modes.currentModeId, 'default');
});

const FULL_CONFIG = {
  sessionId: 'cfg',
  configOptions: [
    {
      id: 'mode',
      name: 'Mode',
      category: 'mode',
      type: 'select',
      currentValue: 'default',
      options: [
        { value: 'default', name: 'Default' },
        { value: 'auto', name: 'Auto' },
      ],
    },
  ],
};

test('the Full access carry sets a config-option mode, and a refusal is not an error for the switch', async (t) => {
  const s = setup(t, { newSession: async () => FULL_CONFIG, anchors: FULL_ANCHORS, setConfig: () => ({}) });
  await s.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await s.chats.patchMeta('chat', { config: { permission: 'full-access' } });
  assert.equal((await s.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' })).ready, true);
  const set = s.sp.procs[0].received.find((m: any) => m.method === 'session/set_config_option');
  assert.deepEqual([set.params.configId, set.params.value], ['mode', 'auto']);

  const refused = setup(t, {
    newSession: async () => FULL_CONFIG,
    anchors: FULL_ANCHORS,
    setConfig: () => {
      throw new Error('mode refused');
    },
  });
  await refused.runner.perform('chat', { harness: 'claude', model: '', mode: 'auto' });
  await refused.chats.patchMeta('chat', { config: { permission: 'full-access' } });
  assert.equal((await refused.runner.perform('chat', { harness: 'acp:opencode', model: '', mode: 'auto' })).ready, true);
  assert.ok(!refused.events.some((e) => e.kind === 'toast' && e.level === 'error'));
});
