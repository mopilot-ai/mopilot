// What a machine chat may do when it changes agents (#6336): every change of agent on a Host is one nobody confirmed there, so the chat never ends with more access than it had. Full access goes down to the next row and the Host's divider says so; a Plan chat whose target has no plan mode stays on its agent and its message goes out at once; a chat continued from another Host is not a change of agent. Through the real Host runtime for Claude Code, Codex and another agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type Agent, AGENTS, base, openAll, until } from './support/host/switchKit.ts';

const FULL_LOWERED = /Full access lowered to Ask for approval$/;
const permissionOf = (h: any, chatId: string) => h.sessions.chats.record(chatId).meta?.config?.permission;
const switchItems = (h: any, chatId: string) =>
  h.frames
    .filter((m: any) => m.chatId === chatId && m.frame?.t === 'durable' && m.frame.item?.t === 'switch')
    .map((m: any) => m.frame.item);

async function started(h: any, from: Agent, permission: string) {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(base, 'cwd-')));
  const chatId = AGENTS[from].id();
  await h.call('chat.subscribe', chatId);
  await h.call('chat.start', chatId, { harness: AGENTS[from].harness, text: 'FIRSTWORDS', cwd, permission });
  await h.idle(chatId, 1);
  return chatId;
}

for (const [from, to] of [
  ['claude', 'codex'],
  ['codex', 'claude'],
  ['claude', 'acp'],
  ['codex', 'acp'],
] as [Agent, Agent][]) {
  test(`a ${from} chat on Full access that moves to ${to} is lowered, and the Host's divider says so`, async () => {
    const h = await openAll(fs.mkdtempSync(path.join(base, 'f-')));
    try {
      const chatId = await started(h, from, 'full-access');
      await h.call('chat.switch', chatId, { harness: AGENTS[to].harness });
      await h.call('chat.send', chatId, { text: 'SECONDWORDS' });
      await h.idle(chatId, 2);
      assert.equal(h.sessions.controller.ref(chatId).kind, AGENTS[to].harness);
      // a first-tier target is on the next row below, the agent's own mode is the Ask one it has
      if (to !== 'acp') assert.equal(permissionOf(h, chatId), 'auto-review');
      const [note] = switchItems(h, chatId);
      assert.match(note.text, to === 'acp' ? FULL_LOWERED : /Full access lowered to Approve for me$/);
      assert.deepEqual(h.lane(chatId).at(-1), { harness: AGENTS[to].harness, pendingSwitch: null });
    } finally {
      await h.close();
    }
  });
}

test('a chat below Full access keeps its row and its divider has nothing to say about access', async () => {
  const h = await openAll(fs.mkdtempSync(path.join(base, 'k-')));
  try {
    const chatId = await started(h, 'claude', 'auto-review');
    await h.call('chat.switch', chatId, { harness: 'codex' });
    await h.call('chat.send', chatId, { text: 'SECONDWORDS' });
    await h.idle(chatId, 2);
    assert.equal(permissionOf(h, chatId), 'auto-review');
    assert.doesNotMatch(switchItems(h, chatId)[0].text, /Full access/);
  } finally {
    await h.close();
  }
});

for (const [from, to] of [
  ['claude', 'acp'],
  ['codex', 'acp'],
] as [Agent, Agent][]) {
  test(`a ${from} chat in Plan whose ${to} target has no plan mode stays: its message goes out at once on ${from}, nothing is held, no divider`, async () => {
    const dir = fs.mkdtempSync(path.join(base, 'p-'));
    const h = await openAll(dir);
    try {
      const chatId = await started(h, from, 'plan');
      await h.call('chat.switch', chatId, { harness: AGENTS[to].harness });
      assert.deepEqual(h.lane(chatId).at(-1), { pendingSwitch: { harness: AGENTS[to].harness } });
      const before = h.prompts[from]().length;
      await h.call('chat.send', chatId, { text: 'SECONDWORDS plan question' });
      await h.idle(chatId, 2);
      // the chat is where it was and the message went to its agent
      assert.equal(h.sessions.controller.ref(chatId).kind, AGENTS[from].harness);
      assert.equal(h.prompts[from]().length, before + 1);
      assert.match(h.prompts[from]().at(-1) as string, /SECONDWORDS plan question/);
      // the choice is spent: the lane clears it, the Host holds none, a client that subscribes later sees none, and it writes no divider
      assert.deepEqual(h.lane(chatId).at(-1), { pendingSwitch: null });
      assert.equal(h.sessions.state.get(chatId).pendingSwitch, null);
      const late = await h.hello(chatId);
      assert.equal(late.find((m: any) => m.frame?.t === 'hello')?.frame.chatState.pendingSwitch, null);
      assert.equal(switchItems(h, chatId).length, 0);
      assert.equal(h.sessions.chats.record(chatId).segments.length, 1);
      // a restart does not bring the choice back
      await h.close();
      const again = await openAll(dir);
      try {
        assert.equal(again.sessions.state.get(chatId)?.pendingSwitch ?? null, null);
      } finally {
        await again.close();
      }
    } finally {
      await h.close().catch(() => undefined);
    }
  });
}

test('a Plan chat moves to an agent that has a plan mode: Plan stays', async () => {
  const h = await openAll(fs.mkdtempSync(path.join(base, 'q-')));
  try {
    const chatId = await started(h, 'claude', 'plan');
    await h.call('chat.switch', chatId, { harness: 'codex' });
    await h.call('chat.send', chatId, { text: 'SECONDWORDS' });
    await h.idle(chatId, 2);
    assert.equal(h.sessions.controller.ref(chatId).kind, 'codex');
    assert.equal(permissionOf(h, chatId), 'plan');
  } finally {
    await h.close();
  }
});

test('an agent with no mode at all cannot hold the chat\u2019s access: the choice is dropped and the message goes out where the chat is', async () => {
  const h = await openAll(fs.mkdtempSync(path.join(base, 'n-')), { claude: true, codex: true }, { acpModes: false });
  try {
    const chatId = await started(h, 'claude', 'default');
    await h.call('chat.switch', chatId, { harness: 'acp:fake' });
    await h.call('chat.send', chatId, { text: 'SECONDWORDS' });
    await h.idle(chatId, 2);
    assert.equal(h.sessions.controller.ref(chatId).kind, 'claude');
    assert.equal(h.sessions.state.get(chatId).pendingSwitch, null);
  } finally {
    await h.close();
  }
});

test('after a drop the person can choose the agent again, and a choice taken back or a retry meets no old refusal', async () => {
  const h = await openAll(fs.mkdtempSync(path.join(base, 'r-')));
  try {
    const chatId = await started(h, 'claude', 'plan');
    await h.call('chat.switch', chatId, { harness: 'acp:fake' });
    await h.call('chat.send', chatId, { text: 'SECONDWORDS' });
    await h.idle(chatId, 2);
    // out of Plan by the Host's own permission control, the same choice now settles
    await h.call('chat.permit', chatId, { value: 'default' });
    await h.call('chat.switch', chatId, { harness: 'acp:fake' });
    await h.call('chat.send', chatId, { text: 'THIRDWORDS' });
    await h.idle(chatId, 3);
    assert.equal(h.sessions.controller.ref(chatId).kind, 'acp:fake');
    await until(() => switchItems(h, chatId).length === 1);
  } finally {
    await h.close();
  }
});
