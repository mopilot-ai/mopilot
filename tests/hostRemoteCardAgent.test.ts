// A card a machine chat raises names the agent the chat runs on now (electron/host/remoteChats.cjs, remoteChatState.cjs): a switch on the machine keeps the chat's id, so a permission carries the agent kept for the chat since, and a question is labelled by it; a chat never switched keeps the agent its id names (#6077).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { FakeItems, createRemoteChats, ev, fakeHost } from './support/host/remoteChatsKit.ts';

const require = createRequire(import.meta.url);
const { laneOf } = require('../electron/host/wiring.cjs');

const CHAT = 'acp:host-claude:c1';

function world(kept: Record<string, string>) {
  const host = fakeHost();
  const emitted: any[] = [];
  const opened: any[] = [];
  const chats = createRemoteChats({
    items: new FakeItems(),
    hostFor: () => host,
    ownerOf: () => ({ hostId: 'box', folder: '/srv/work' }),
    emit: (e: object) => emitted.push(e),
    questions: () => ({ openRemote: (o: any) => void opened.push(o), closeRemote: () => undefined }),
    now: () => 1000,
    agentOf: (chatId: string) => kept[chatId],
  });
  return { host, chats, emitted, opened };
}

test('after a switch the permission card carries the agent the chat runs on now, and a question is labelled by it', async () => {
  const w = world({ [CHAT]: 'codex' });
  w.chats.follow(CHAT);
  await w.chats.settled(CHAT);
  w.host.fire.patch(CHAT, 1, ev({ kind: 'permission', requestId: 'p1', turnId: 't1' }));
  w.host.fire.patch(CHAT, 2, ev({ kind: 'question', turnId: 't1', question: { id: 'q1', kind: 'question', message: 'Which?' } }));
  await w.chats.settled(CHAT);
  const card = w.emitted.find((e) => e.kind === 'permission');
  assert.equal(card?.agent, 'codex');
  assert.equal(w.opened[0]?.label, 'Codex');
});

test('a basic agent the chat moved to labels its question by its own name', async () => {
  const w = world({ [CHAT]: 'acp:kimi' });
  w.chats.follow(CHAT);
  await w.chats.settled(CHAT);
  w.host.fire.patch(CHAT, 1, ev({ kind: 'question', turnId: 't1', question: { id: 'q1', kind: 'question', message: 'Which?' } }));
  await w.chats.settled(CHAT);
  assert.equal(w.opened[0]?.label, 'Kimi Code');
});

test('a chat never switched keeps the agent its id names: its card carries none, its question is labelled by its id', async () => {
  const w = world({});
  for (const id of [CHAT, 'acp:host-codex:c2', 'acp:kimi:c3']) {
    w.chats.follow(id);
    await w.chats.settled(id);
    w.host.fire.patch(id, 1, ev({ kind: 'permission', requestId: 'p1', turnId: 't1' }));
    w.host.fire.patch(id, 2, ev({ kind: 'question', turnId: 't1', question: { id: 'q1', kind: 'question', message: 'Which?' } }));
    await w.chats.settled(id);
  }
  assert.ok(w.emitted.filter((e) => e.kind === 'permission').every((e) => !('agent' in e)));
  assert.deepEqual(
    w.opened.map((o) => o.label),
    ['Claude Code', 'Codex', 'The agent'],
  );
});

test('the lane reads the agent kept in the chat’s config, and nothing for a chat with none or no chats at all', () => {
  const records: Record<string, any> = {
    moved: { meta: { config: { hostAgent: 'codex' } } },
    blank: { meta: { config: { hostAgent: '' } } },
    plain: { meta: {} },
  };
  const { agentOf } = laneOf({ handle: () => undefined }, () => true, {
    live: { chats: { get: (id: string) => records[id] } },
    broadcastAll: () => undefined,
  });
  assert.equal(agentOf('moved'), 'codex');
  for (const id of ['blank', 'plain', 'missing']) assert.equal(agentOf(id), undefined);
  assert.equal(laneOf({ handle: () => undefined }, () => true, undefined).agentOf('moved'), undefined);
});

test('the state lane alone, with nothing to tell: an attention, an agent and a question go nowhere and label by the id', async () => {
  const opened: any[] = [];
  const { createChatState } = require('../electron/host/remoteChatState.cjs');
  const lane = createChatState({
    items: new FakeItems(),
    emit: () => undefined,
    state: () => null,
    questions: () => ({ openRemote: (o: any) => void opened.push(o), closeRemote: () => undefined }),
    now: () => 1000,
    note: () => undefined,
  });
  await lane.apply({ chatId: CHAT, gone: false }, { attention: 'approval', harness: 'codex' });
  lane.question({ chatId: CHAT, host: fakeHost() }, { question: { id: 'q1', kind: 'question', message: 'Which?' } });
  assert.equal(opened[0]?.label, 'Claude Code');
});
