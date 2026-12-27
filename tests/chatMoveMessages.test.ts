// The messages around a move, over main's real IPC, controller, chat store and peer service: what arrives while the chat moves waits and goes out in the new folder, and the message that carries the conversation keeps its own pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { message, setup } from './support/acp-switch-world.ts';
import { tick } from './support/async-scenarios.ts';
import { waitFor } from './support/waitFor.ts';
import { TO } from './support/chat-move-world.ts';
import { withoutHandoffImages } from '../shared/handoffImages.mjs';

const require = createRequire(import.meta.url);
const { register } = require('../electron/app/ipc/chatMove.cjs');
const { PeerMessageService } = require('../electron/session/peerMessages.cjs');
const { acquireFolderMutation } = require('../electron/session/folderMutation.cjs');
const { addGuard, addHook } = require('../electron/session/hookChain.cjs');
const { turnParams } = require('../electron/harness/codexParams.cjs');
const { sendChild } = require('../electron/session/orchestration/childDelivery.cjs');

const seg = (kind: string, nativeId: string, start = 0, count: number | null = null) => ({
  kind,
  nativeId,
  instance: null,
  provider: null,
  model: '',
  start,
  count,
});

/** The chat and a linked one on Codex, with the move's IPC; the copy of a thread is made when `copied` is called. */
function app(t: any, segments = [seg('codex', 'x1')], turns: any[] = [{ id: 't1', status: 'completed', items: [] }]) {
  const s = setup(t);
  for (const [id, segs] of [
    ['chat', segments],
    ['linked', [seg('codex', 'y1')]],
  ] as const) {
    s.chats.commit(s.chats.record(id));
    s.chats.commit({ ...s.chats.record(id), segments: segs });
  }
  s.runner.chatTurns = async (id: string) => ({
    segs: s.chats.record(id).segments.map((x: any) => ({ ...x })),
    cwd: '/work/alpha',
    failed: [],
    turns,
  });
  let copied: (() => void) | undefined;
  const handlers: Record<string, any> = {};
  register(
    { handle: (name: string, fn: any) => (handlers[name] = fn), on() {} } as any,
    {
      live: {
        controller: s.controller,
        switchRunner: s.runner,
        chats: s.chats,
        codex: {
          fork: () => new Promise((r) => (copied = () => r({ thread: { id: 'x2' } }))),
          request: async () => ({ goal: null }),
          threadDelete: async () => {},
        },
      },
      claude: { scheduled: () => false, chatMoved() {} },
    } as any,
  );
  const move = () => handlers['chats:move']({}, 'chat', TO);
  const copying = () => waitFor(() => copied, 'the copy to be asked for');
  const sentTo = (key: string) => s.sent.filter((x: any) => x.ref.key === key).map((x: any) => x.item);
  return { ...s, move, copying, copied: () => copied!(), sentTo, preview: () => handlers['chats:movePreview']({}, 'chat') };
}

test("a linked chat's answer that arrives while its asker moves is delivered in the new folder", async (t) => {
  const a = app(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'move-peer-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const service = new PeerMessageService({
    file: path.join(dir, 'journal.json'),
    controller: a.controller,
    exists: (id: string) => a.chats.records.has(id),
    authorize: () => true,
    gate: () => null,
  });
  addGuard(a.controller, 'beforeDispatch', (e: any) => service.beforeDispatch(e));
  addGuard(a.controller, 'onDispatchResult', (e: any) => service.result(e));
  addHook(a.controller, 'onFinished', (e: any) => service.finished(e));
  const asked = await service.send('chat', { targetChatId: 'linked', requestId: 'r1', body: 'Review it' });
  await waitFor(() => service.get('chat', asked.id).delivery === 'delivered', 'the question to reach the linked chat');

  const moving = a.move();
  await a.copying();
  a.controller.rt('linked').lastText = 'Reviewed';
  a.controller.end('linked');
  const reply = () => service.data.messages.find((m: any) => m.replyTo === asked.id);
  await waitFor(() => reply(), 'the answer to be sent');
  await tick();
  assert.equal(reply().delivery, 'queued');
  a.copied();
  assert.deepEqual(await moving, { ok: true });
  await waitFor(() => reply().delivery === 'delivered', 'the answer to be delivered');
  assert.equal(service.get('chat', asked.id).reply, 'received');
  assert.equal(a.state.get('chat').turn, 'running');
  assert.equal(a.sentTo('x1').length, 0);
  assert.match(a.sentTo('x2')[0].text, /Reviewed/);
});

test('a message sent while the chat moves waits, and goes out in the old folder when the move does not happen', async (t) => {
  const a = app(t);
  let moving = a.move();
  await a.copying();
  assert.equal((await a.controller.send('chat', message('one'), null, true)).action, 'queued');
  assert.equal(a.preview().blocked, 'Its folder is being changed. Try again in a moment');
  assert.equal((await a.move()).ok, false);
  // the copy ends in a chat that changed meanwhile
  a.chats.commit({ ...a.chats.record('chat'), segments: [{ ...a.chats.record('chat').segments[0], model: 'other' }] });
  a.copied();
  assert.deepEqual(await moving, { ok: false, error: 'The chat changed while it was moving' });
  await waitFor(() => a.sentTo('x1').length, 'the message to go out');
  a.controller.end('chat');
  await tick();

  // a linked chat's merge into the folder holds the move as it holds a message
  const release = acquireFolderMutation(a.controller, 'chat');
  assert.equal((await a.move()).error, 'Its folder is being changed. Try again in a moment');
  release();
  // a chat whose agent stopped can move, and takes its next message there
  a.state.patch('chat', { turn: 'crashed', crashed: 'gone' });
  moving = a.move();
  await tick();
  await a.controller.send('chat', message('two'), null, true);
  await a.copying();
  a.copied();
  assert.deepEqual(await moving, { ok: true });
  await waitFor(() => a.sentTo('x2').length, 'the message to go out in the new folder');
  assert.equal(a.sentTo('x2')[0].text, 'message two');
});

test("a parent's message to a linked chat that moves is queued ahead of what comes later, and its receipt says so", async (t) => {
  const a = app(t);
  const orch = {
    o: { controller: a.controller, chats: a.chats, deliverFamily: (id: string, item: any) => a.controller.deliverFamily(id, item) },
    archived: () => false,
  };
  const moving = a.move();
  await a.copying();
  const receipt = sendChild(orch, 'chat', message('from the parent'));
  await tick();
  assert.equal((await a.controller.send('chat', message('mine'), null, true)).action, 'queued');
  a.copied();
  assert.deepEqual(await moving, { ok: true });
  assert.deepEqual(await receipt, { started: false, queued: true });
  await waitFor(() => a.sentTo('x2').length, 'the first message to go out in the new folder');
  assert.equal(a.sentTo('x2')[0].text, 'message from the parent');
  assert.deepEqual(
    a.state.get('chat').queue.map((q: any) => q.text),
    ['message mine'],
  );
});

test('the message that gives a new session the conversation keeps its own picture', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'move-picture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [earlier, mine] = ['earlier.png', 'mine.png'].map((name) => path.join(dir, name));
  for (const file of [earlier, mine]) fs.writeFileSync(file, 'png');
  const said = (id: string, ...content: any[]) => ({ id, status: 'completed', items: [{ type: 'userMessage', id: `u-${id}`, content }] });
  // back on Codex after Claude Code, so the move starts a new session
  const a = app(
    t,
    [seg('codex', 'x1', 0, 1), seg('claude', 'c1', 1, 1), seg('codex', 'x1', 2)],
    [said('t1', { type: 'text', text: 'like this' }, { type: 'localImage', path: earlier }), said('t2'), said('t3')],
  );
  assert.equal(a.preview().handoff, true);
  assert.deepEqual(await a.move(), { ok: true });
  const attachments = [{ kind: 'image', path: mine, name: 'mine.png' }];
  await a.controller.send('chat', { ...message('one'), text: 'and this one', attachments }, null, true);
  const item = a.sentTo('cx')[0];
  const { input } = turnParams('cx', 'c', item, { permission: 'default' }, TO.cwd);
  // what the transcript, Retry and a later handoff show of it
  assert.deepEqual(
    withoutHandoffImages(input).filter((c: any) => c.type === 'localImage'),
    [{ type: 'localImage', path: mine }],
  );
  // the earlier picture is named by its file, and nothing says it is attached
  assert.ok(item.opts.prefix.includes(JSON.stringify(earlier)));
  assert.doesNotMatch(item.opts.prefix, /from earlier in this conversation (is|are) attached/);
});
