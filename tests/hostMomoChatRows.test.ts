// The conversation in MoMo's chat on a Host: every turn of its main chat becomes a row of the one stream both clients draw (the owner's words when it starts, MoMo's reply or the harness's failure when it ends), a background run's turns stay out of it, a turn with no words adds nothing, its words are cut to a row's size, and a row that cannot be written is reported without failing the turn. The wire side (host/src/protocol.mjs) hands the turn's start and its finished reply to those methods and to no other chat's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore: plain ESM without declarations
import { createMomoHome } from '../host/src/momoHome.mjs';
// @ts-ignore
import { CHAT_WORDS_CAP, createMomoRows, replyRow, rowsShape, turnWords, userRow } from '../host/src/momoRows.mjs';
// @ts-ignore
import { createFileSafeStorage } from '../host/src/secretStore.mjs';
// @ts-ignore
import { createProtocol } from '../host/src/protocol.mjs';
// @ts-ignore
import { createEpochStore } from '../host/src/epochs.mjs';
// @ts-ignore
import { createGuard } from '../host/src/guard.mjs';
// @ts-ignore
import { createLedger } from '../host/src/ledger.mjs';
import { world as chatsWorld } from './support/host/momoChatsWorld.ts';
import { waitFor } from './support/waitFor.ts';

/** A running home with a rows store and a chat that is (or is not) the main one. */
async function world(t: any, { main = (id: string) => id === 'main' }: { main?: (id: string) => boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-chat-rows-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { at: 1_700_000_000_000, now: () => clock.at };
  const reports: string[] = [];
  const home = createMomoHome({
    hostId: 'home-aaaa-1111',
    dataDir: path.join(dir, 'data'),
    safeStorage: createFileSafeStorage(path.join(dir, 'config')),
    clock,
    report: (m: string) => reports.push(m),
  });
  await home.grant({ account: 'a1', features: ['momo'] });
  await home.start({ name: 'Studio' });
  const h: any = home;
  h.chats = { isMain: main };
  const rows = createMomoRows({
    store: home.data.sealed('chat-rows.json', rowsShape),
    stamp: () => home.stamp(),
    hasChat: () => true,
  });
  h.rows = rows;
  return { home, rows, clock, reports };
}

const startEvent = (turnId = 't1', text = 'what you can do?') => ({
  kind: 'turnStart',
  key: 'main',
  turnId,
  user: { id: `u-${turnId}`, content: [{ type: 'text', text, text_elements: [] }] },
});

test('a turn of the main chat becomes your row and MoMo’s row, under the turn id and its reply id', async (t) => {
  const w = await world(t);
  w.home.turnStarted('main', startEvent());
  w.home.turnReply('main', { turnId: 't1', text: 'I can read your mail, keep notes and remind you.', error: null });
  await waitFor(() => w.rows.list().rows.length === 2, 'both rows of the turn');
  assert.deepEqual(
    w.rows.list().rows.map((r: any) => [r.kind, r.id, r.text]),
    [
      ['user', 't1', 'what you can do?'],
      ['assistant', 'reply:t1', 'I can read your mail, keep notes and remind you.'],
    ],
  );
  const [user, reply] = w.rows.list().rows;
  assert.equal(user.delivery, 'accepted', 'the home has it: the device’s own outbox row is replaced, never shown twice');
  assert.deepEqual([reply.source, reply.whyTold, reply.notNeeded], [null, null, null], 'a chat reply is not a notice');
  // the same turn told again (a replay, a duplicate event) keeps one row of each
  w.home.turnStarted('main', startEvent());
  w.home.turnReply('main', { turnId: 't1', text: 'I can read your mail, keep notes and remind you.', error: null });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(w.rows.list().rows.length, 2, 'a repeated turn never duplicates a row');
});

test('a failure with no words of its own is shown in the harness’s words, and a turn with neither adds no row', async (t) => {
  const w = await world(t);
  w.home.turnReply('main', { turnId: 't1', text: '', error: "You've hit your 5-hour limit · resets 1am" });
  w.home.turnReply('main', { turnId: 't2', text: '   ', error: null });
  await waitFor(() => w.rows.list().rows.length === 1, 'the failure row');
  assert.deepEqual(
    w.rows.list().rows.map((r: any) => [r.id, r.text]),
    [['reply:t1', "You've hit your 5-hour limit · resets 1am"]],
  );
});

test('a background run, a turn with no words and a Host that is not the home write nothing', async (t) => {
  const w = await world(t, { main: (id: string) => id !== 'routine' });
  w.home.turnStarted('routine', startEvent('r1', 'Read the invoice'));
  w.home.turnReply('routine', { turnId: 'r1', text: 'Done' });
  w.home.turnStarted('main', startEvent('t3', '   '));
  w.home.turnStarted('main', { kind: 'turnStart', key: 'main', turnId: 't4' });
  // nothing is written: give a write that should never happen the same chance as the ones above
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(w.rows.list().rows, [], 'a background run stays its own chat; no words, no row');
});

test('a home that is not running, one with no rows and a chat not marked main keep nothing and throw nothing', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-chat-rows-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = createMomoHome({
    hostId: 'home-aaaa-1111',
    dataDir: path.join(dir, 'data'),
    safeStorage: createFileSafeStorage(path.join(dir, 'config')),
    report: () => undefined,
  });
  await home.grant({ account: 'a1', features: ['momo'] });
  const h: any = home;
  h.chats = { isMain: () => true };
  h.rows = { put: () => assert.fail('nothing is written before the home starts') };
  home.turnStarted('main', startEvent('t1'));
  home.turnReply('main', { turnId: 't1', text: 'gone' });
  await home.start({ name: 'Studio' });
  const rows = createMomoRows({
    store: home.data.sealed('chat-rows.json', rowsShape),
    stamp: () => home.stamp(),
    hasChat: () => true,
  });
  h.rows = null;
  home.turnStarted('main', startEvent('t2'));
  home.turnReply('main', { turnId: 't2', text: 'no rows store' });
  h.rows = rows;
  h.chats = undefined;
  home.turnStarted('main', startEvent('t3'));
  home.turnReply('main', { turnId: 't3', text: 'no chats' });
  h.chats = {};
  home.turnStarted('main', startEvent('t4'));
  home.turnReply('main', { turnId: 't4', text: 'no mark' });
  home.turnStarted('main', { kind: 'turnStart', key: 'main', turnId: 't5' });
  home.turnReply('main', null);
  home.turnStarted('main', undefined);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(rows.list().rows, []);
});

test('only the text blocks of a message are its words', async (t) => {
  const w = await world(t);
  w.home.turnStarted('main', {
    kind: 'turnStart',
    key: 'main',
    turnId: 't1',
    user: {
      content: [
        { type: 'image', path: '/tmp/a.png' },
        { type: 'text', text: ' look at this ' },
        { type: 'text', text: 7 },
      ],
    },
  });
  await waitFor(() => w.rows.list().rows.length === 1, 'the words of the message');
  assert.equal(w.rows.list().rows[0].text, 'look at this');
});

test('the words of one row are cut to its size, on a whole character, and say the rest is missing', async (t) => {
  const w = await world(t);
  w.home.turnReply('main', { turnId: 't1', text: `${'x'.repeat(CHAT_WORDS_CAP - 1)}😀tail`, error: null });
  await waitFor(() => w.rows.list().rows.length === 1, 'the cut row');
  const text = w.rows.list().rows[0].text;
  assert.ok(text.length <= CHAT_WORDS_CAP, `kept ${text.length} units`);
  assert.ok(text.endsWith('…'), 'the cut is marked');
  assert.equal(text.isWellFormed(), true, 'an emoji is never left half cut');
});

test('the row builders say nothing for a turn with no id or no words', () => {
  assert.equal(userRow(undefined, undefined, 1), null);
  assert.equal(userRow('t', null, 1), null);
  assert.equal(userRow('t', '  ', 1), null);
  assert.equal(turnWords(undefined), '');
  assert.equal(replyRow(undefined, 1), null);
  assert.equal(replyRow({ turnId: 't' }, 1), null);
  const why = replyRow({ turnId: 't', text: null, error: 'a reason' }, 5);
  assert.deepEqual(why && [why.id, why.text], ['reply:t', 'a reason'], 'the harness’s words stand in for the reply');
});

test('a row that cannot be kept is reported and the turn is not failed', async (t) => {
  const w = await world(t);
  const h: any = w.home;
  h.rows = {
    put: () => Promise.reject(new Error('the disk is full')),
  };
  w.home.turnStarted('main', startEvent('t1'));
  w.home.turnReply('main', { turnId: 't1', text: 'Answer' });
  await waitFor(() => w.reports.length === 2, 'both reports');
  assert.deepEqual(w.reports, [
    "MoMo's chat could not keep your message: the disk is full",
    "MoMo's chat could not keep MoMo's reply: the disk is full",
  ]);
});

/** A protocol over a runtime whose event stream the test drives, with MoMo's home replaced by a spy. */
function wire(t: any) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-wire-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const quiet = { report: () => undefined };
  const epochs = createEpochStore(path.join(dir, 'e.json'), quiet);
  const guard = createGuard({ epochs, ledger: createLedger(path.join(dir, 'l'), quiet) });
  const runtime: any = { host: new EventEmitter(), send: async () => ({ turnId: 't1' }) };
  /** @type {any[]} */
  const calls: any[] = [];
  const momo = {
    turnEnded: (chatId: string, end: any) => calls.push(['ended', chatId, end.stopReason]),
    turnStarted: (chatId: string, e: any) => calls.push(['started', chatId, e.user.content[0].text]),
    turnReply: (chatId: string, item: any) => calls.push(['reply', chatId, item.text, item.error]),
  };
  const protocol = createProtocol({ runtime, epochs, guard, status: () => ({ running: true }), momo });
  return { runtime, calls, dir, protocol };
}

test('the wire gives MoMo the turn’s start, its end and its finished words, in that order', async (t) => {
  const w = wire(t);
  w.runtime.host.emit('event', {
    kind: 'turnStart',
    key: 'claude:momo1',
    turnId: 't1',
    user: { content: [{ type: 'text', text: 'what you can do?' }] },
  });
  w.runtime.host.emit('event', {
    kind: 'update',
    key: 'claude:momo1',
    turnId: 't1',
    update: { sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: 'I can help with mail and notes.' } },
  });
  w.runtime.host.emit('event', { kind: 'turnEnd', key: 'claude:momo1', turnId: 't1', stopReason: 'end_turn' });
  assert.deepEqual(w.calls, [
    ['started', 'claude:momo1', 'what you can do?'],
    ['ended', 'claude:momo1', 'end_turn'],
    ['reply', 'claude:momo1', 'I can help with mail and notes.', null],
  ]);
});

test('a turn a Host stopped outside the live stream still writes its reason as a row', async (t) => {
  const w = wire(t);
  // a Host that restarted mid-turn: the journal is given the end and its assistant item, but no event reaches the live path
  w.protocol.interrupted([['t1', 'claude:momo1']]);
  assert.deepEqual(w.calls.at(-1), ['reply', 'claude:momo1', '', 'The host stopped while this turn was running.']);
});

test('a Home that predates the chat rows is still served: the turn runs as before', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-wire-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const quiet = { report: () => undefined };
  const epochs = createEpochStore(path.join(dir, 'e.json'), quiet);
  const guard = createGuard({ epochs, ledger: createLedger(path.join(dir, 'l'), quiet) });
  const runtime: any = { host: new EventEmitter(), send: async () => ({ turnId: 't1' }) };
  const ends: string[] = [];
  createProtocol({ runtime, epochs, guard, status: () => ({ running: true }), momo: { turnEnded: (id: string) => ends.push(id) } });
  runtime.host.emit('event', { kind: 'turnStart', key: 'claude:old', turnId: 't1', user: { content: [{ type: 'text', text: 'hi' }] } });
  runtime.host.emit('event', { kind: 'turnEnd', key: 'claude:old', turnId: 't1', stopReason: 'end_turn' });
  assert.deepEqual(ends, ['claude:old']);
});

test('a turn with no chat key tells MoMo nothing', async (t) => {
  const w = wire(t);
  w.runtime.host.emit('event', { kind: 'turnStart', turnId: 't9' });
  w.runtime.host.emit('event', { kind: 'turnEnd', turnId: 't9', stopReason: 'end_turn' });
  assert.deepEqual(w.calls, []);
});

test('a failed turn’s wire reply carries the harness’s words as its error', async (t) => {
  const w = wire(t);
  w.runtime.host.emit('event', { kind: 'turnStart', key: 'claude:momo1', turnId: 't2', user: { content: [{ type: 'text', text: 'hi' }] } });
  w.runtime.host.emit('event', {
    kind: 'update',
    key: 'claude:momo1',
    turnId: 't2',
    update: {
      sessionUpdate: 'agent_message_chunk',
      messageId: 'm2',
      content: { type: 'text', text: "You've hit your 5-hour limit · resets 1am" },
    },
  });
  w.runtime.host.emit('event', {
    kind: 'turnEnd',
    key: 'claude:momo1',
    turnId: 't2',
    stopReason: 'error',
    error: { message: "You've hit your 5-hour limit · resets 1am", code: 'rate_limit' },
  });
  assert.deepEqual(w.calls.at(-1), [
    'reply',
    'claude:momo1',
    "You've hit your 5-hour limit · resets 1am",
    "You've hit your 5-hour limit · resets 1am",
  ]);
});

test('the real chats on a Host write only the current main chat, and a brain change makes the old one a previous chat', async (t) => {
  const w = await chatsWorld();
  try {
    w.home.rows = createMomoRows({
      store: w.home.data.sealed('chat-rows.json', rowsShape),
      stamp: () => w.home.stamp(),
      hasChat: () => !!w.home.chats?.main(),
    });
    const { chatId } = await w.chats.start({ harness: 'claude' });
    w.home.turnStarted(chatId, { kind: 'turnStart', key: chatId, turnId: 't1', user: { content: [{ type: 'text', text: 'hello' }] } });
    w.home.turnReply(chatId, { turnId: 't1', text: 'Hi' });
    await waitFor(() => w.home.rows!.list().rows.length === 2, 'the main chat’s rows');
    // a background run is MoMo’s, but not its conversation
    const bg = w.chats.startBackground('claude', 'routine');
    w.home.turnStarted(bg, { kind: 'turnStart', key: bg, turnId: 'r1', user: { content: [{ type: 'text', text: 'read it' }] } });
    w.home.turnReply(bg, { turnId: 'r1', text: 'Done' });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(w.home.rows.list().rows.length, 2, 'a background run stays out of the chat');
    // a brain change replaces the main chat; the old one is no longer main, so its turns do not land in the new conversation
    const acp = await w.chats.start({ harness: 'acp:opencode' });
    assert.equal(w.chats.isMain(chatId), false);
    assert.equal(w.h.sessions.chats.records.get(chatId)?.meta?.momo, 'previous');
    assert.equal(w.chats.isMain(acp.chatId), true);
    w.home.turnStarted(chatId, { kind: 'turnStart', key: chatId, turnId: 't2', user: { content: [{ type: 'text', text: 'old chat' }] } });
    w.home.turnReply(chatId, { turnId: 't2', text: 'old answer' });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(w.home.rows.list().rows.length, 2, 'the replaced chat is not the one chat');
  } finally {
    await w.h.close();
  }
});
