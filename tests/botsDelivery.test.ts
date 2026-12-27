// What a bot is sent, through the app's own ChatController: a message its agent refuses counts as not sent and is not left behind in the chat's queue, so a reminder is tried again instead of going out twice or never; one sent while a turn runs goes after that turn; the owner's words on an item arrive as their own message.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { world as ipcWorld } from './support/molly-ipc-world.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { SessionStore } = require('../electron/session/state.cjs');
const { ChatController } = require('../electron/session/controller.cjs');

const SIGNED_OUT = 'Not logged in. Please run /login';

/** The Bots service over a real controller, whose Codex adapter takes a message or refuses it as `agent.refuses` says. */
function setup() {
  const agent = { refuses: null as string | null, took: [] as { chatId: string; text: string; human: boolean }[] };
  let clock = new Date(2026, 11, 23, 10).getTime();
  let turn = 0;
  const startTurn = async (chatId: string, _ref: unknown, item: any) => {
    if (agent.refuses) return { started: false, error: agent.refuses };
    agent.took.push({ chatId, text: item.text, human: item.opts.human === true });
    return { started: true, turnId: `turn-${++turn}` };
  };
  const w = ipcWorld({
    now: () => clock,
    controllerOf: (chats: any) =>
      new ChatController({
        state: new SessionStore(),
        chats,
        codex: { startTurn, steer: startTurn, peerCapabilities: () => ({ steer: true }) },
        claudeTurns: {},
        acpTurns: {},
      }),
  });
  const ask = async (channel: string, ...args: unknown[]) => (await w.handlers.get(channel)!(...args)) as { value?: any; error?: any };
  return {
    ...w,
    agent,
    controller: w.live.controller,
    ask,
    bots: async () => (await ask('molly:state')).value.bots,
    tick: (ms: number) => (clock += ms),
    done: () => {
      w.stop();
      fs.rmSync(w.dir, { recursive: true, force: true });
    },
  };
}

/** A bot whose Home Chat is open and idle. */
async function withHome() {
  const w = setup();
  const [bot] = await w.bots();
  const { chatId } = (await w.ask('molly:openChat', bot.id, 'home')).value;
  await waitFor(() => w.agent.took.length === 1);
  w.controller.end(chatId);
  return { ...w, bot, chatId };
}

test('a reminder due while the agent is signed out is not counted as sent: tried again, then kept for the owner, and Try again sends it once', async () => {
  const w = await withHome();
  const service = w.live.molly;
  const wait = service.addWait(w.bot.id, { when: '10m', prompt: 'Check the build' });
  w.tick(11 * 60_000);
  w.agent.refuses = SIGNED_OUT;
  await service.tick();
  const queue = () => w.controller.state.get(w.chatId).queue;
  assert.equal(service.store.waits.get(wait.id).status, 'open', 'it was not delivered');
  assert.deepEqual(queue(), [], 'and does not wait in the chat to go out by itself later');
  for (let i = 0; i < 4; i += 1) {
    w.tick(60 * 60_000);
    await service.tick();
  }
  const stuck = (await w.bots())[0];
  assert.equal(stuck.waits[0].spec.undelivered.cause, "The bot's agent is signed out.");
  assert.equal(stuck.agentProblem, 'signed-out');
  assert.deepEqual(queue(), []);
  // signed in again
  w.agent.refuses = null;
  await w.ask('molly:waitRetry', w.bot.id, wait.id);
  await waitFor(() => service.store.waits.get(wait.id).status === 'fired');
  assert.equal(w.agent.took.filter((m) => m.text.includes('Check the build')).length, 1);
  assert.equal((await w.bots())[0].agentProblem, null);
  w.done();
});

test('a reminder due while the bot is working waits for that turn and then goes, once', async () => {
  const w = await withHome();
  const service = w.live.molly;
  w.controller.send(w.chatId, { text: 'Hello', attachments: [], opts: { human: true } }, null);
  await waitFor(() => w.controller.state.get(w.chatId).turn === 'running');
  const wait = service.addWait(w.bot.id, { when: '10m', prompt: 'Check the build' });
  w.tick(11 * 60_000);
  await service.tick();
  assert.equal(service.store.waits.get(wait.id).status, 'fired', 'the chat has it');
  assert.equal(w.agent.took.at(-1)!.text, 'Hello');
  w.controller.end(w.chatId);
  await waitFor(() => w.agent.took.at(-1)!.text.includes('Check the build'));
  w.controller.end(w.chatId);
  assert.equal(w.agent.took.filter((m) => m.text.includes('Check the build')).length, 1);
  w.done();
});

test('the owner’s answer on an item reaches the bot as their own message; one its agent refused changes nothing and says why', async () => {
  const w = await withHome();
  const service = w.live.molly;
  service.addItem(w.bot.id, { title: 'Ship it' });
  service.updateItem(w.bot.id, 1, { status: 'needs_you', ask: { text: 'Now or later?', options: ['Now', 'Later'], recommended: 0 } });
  w.agent.refuses = SIGNED_OUT;
  const refused = await w.ask('molly:itemSay', w.bot.id, 1, 'Later');
  assert.deepEqual(refused, { error: { message: "The bot's agent is signed out.", code: 'not_sent' } });
  assert.equal(service.item(w.bot.id, 1).status, 'needs_you');
  assert.deepEqual(w.controller.state.get(w.chatId).queue, []);
  w.agent.refuses = null;
  const saved = (await w.ask('molly:itemSay', w.bot.id, 1, 'Later')).value;
  assert.equal(saved.status, 'working');
  assert.equal(saved.ask, null);
  const told = w.agent.took.at(-1)!;
  assert.equal(told.chatId, w.chatId);
  assert.equal(told.human, true);
  assert.equal(told.text, 'On item #1 "Ship it" you asked: Now or later?\nMy answer: Later');
  w.done();
});

test('a bot met while its agent is signed out keeps its first-run message for when the agent works', async () => {
  const w = setup();
  const [bot] = await w.bots();
  w.agent.refuses = SIGNED_OUT;
  const { chatId } = (await w.ask('molly:openChat', bot.id, 'home')).value;
  await waitFor(() => w.controller.state.get(chatId).queue.length === 1);
  assert.match(w.controller.state.get(chatId).queue[0].text, new RegExp(bot.name));
  w.done();
});

test('a bot’s turn on its own agent that completed says the agent is fine again; one that failed does not', async () => {
  const w = await withHome();
  const service = w.live.molly;
  w.agent.refuses = SIGNED_OUT;
  await w.ask('molly:itemAdd', w.bot.id, { title: 'Fix it' });
  assert.equal((await w.bots())[0].agentProblem, 'signed-out');
  w.agent.refuses = null;
  const turn = async (outcome: string) => {
    w.controller.send(w.chatId, { text: 'Hello', attachments: [], opts: { human: true } }, null);
    await waitFor(() => w.controller.state.get(w.chatId).turn === 'running');
    w.controller.end(w.chatId, { outcome });
  };
  await turn('failed');
  assert.equal(service.state().bots[0].agentProblem, 'signed-out');
  await turn('completed');
  assert.equal(service.state().bots[0].agentProblem, null);
  w.done();
});
