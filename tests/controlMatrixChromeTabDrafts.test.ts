// A Chrome tab picked for a message that is not sent yet (browser/chromeTabDrafts.cjs): a new chat's waits under its window's draft until the message starts the chat, and one whose chip goes is the user's again. Over real extension and host modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pageOf, pages, pick, pickWorld, until } from './support/chrome-tab-request-kit.ts';
import { waitFor } from './support/waitFor.ts';

export const GUARDS = ['electron/capabilities/browser/', 'electron/chrome-extension/'];

const require = createRequire(import.meta.url);
const { PICKED_MS } = require('../electron/capabilities/browser/chromeTabRequest.cjs');
const { CHAT_IDLE_MS } = require('../electron/capabilities/browser/chromeHost.cjs');
const { HAND_OVER_MS, draftOf, isDraft } = require('../electron/capabilities/browser/chromeTabDrafts.cjs');
const { register: registerAccounts } = require('../electron/app/ipc/accounts.cjs');
const { clearIgnored, recentIgnored } = require('../electron/ignored.cjs');

/** What an extension reports that holds tabs for a chat not started yet, and what the one before it does (0.3.7). */
const NOW = ['panel-tab-admission-v1', 'panel-tab-mentions-v1', 'tab-request-v1', 'tab-drafts-v1'];
const world = (t: any, capabilities = NOW) => pickWorld(t, { capabilities });
/** The new chat of a window, and of another. */
const HOME = draftOf(7);
const OTHER = draftOf(8);

const owner = (w: any, id: number) => w.sessions.owner.get(id) ?? null;
/** The tab group a tab is in, by the session that has it; null for none. */
const group = (w: any, id: number) => {
  const { groupId } = w.chrome.tabsById.get(id);
  return groupId < 0 ? null : ([...w.sessions.chats].find(([, s]: any) => s.groupId === groupId)?.[0] ?? 'another');
};
/** The chip once its tab went back: the title and address alone. */
const plain = (name: string) => `[${name}](mopilot-tab://chrome?url=https%3A%2F%2Fexample.org%2F${name})`;
/** The id of its tab a chip names. */
const held = (chip: string) => chip.match(/held=(\w+)/)![1];
/** The extension's connection drops, as when its worker stops or Chrome quits. What it returns has the worker back, with the sessions it saved. */
async function away(w: any) {
  const { peer } = w.relay;
  await w.shares.peerGone();
  w.relay.peer = null;
  for (const link of [...w.relay.links.values()]) {
    link.resumable = true;
    link.ws.close();
  }
  return async () => {
    await w.restart();
    w.relay.peer = peer;
    w.relay.emit('peer', peer);
  };
}
const turn = () => new Promise((r) => setImmediate(r));

test('CM-Z67: a tab picked for a new chat waits with its window, and goes to the chat the message starts', async (t) => {
  const w = await world(t);
  assert.deepEqual([HOME, isDraft(HOME), isDraft('claude:7'), isDraft('new:chat')], ['new:7', true, false, false]);
  const draft = await w.share('draft', HOME);
  assert.deepEqual([owner(w, draft.id), group(w, draft.id), w.ids(HOME), w.ids('a')], [HOME, HOME, [draft.id], []]);
  const text = await w.send(`Read ${draft.chip}`);
  const [tab] = w.tabs.list('a');
  assert.deepEqual([owner(w, draft.id), group(w, draft.id), w.ids(HOME), w.ids('a')], ['a', 'a', [], [draft.id]]);
  assert.equal(text, `Read ${draft.chip.replace(/held=\w+/, `held=${tab.id}`)}`, 'the chip names the chat’s tab');
  assert.equal(tab.openedByAgent, false, 'the user’s own: it stays open when the chat lets go');
  assert.equal(w.tabs.shares.picked.get(HOME).size, 0, 'and waits for no message of the draft');
  assert.equal(w.sessions.admissions.grants.size, 0);
  // the message is sent: nothing keeps the tab past an idle chat's wait, and taking the chip out of a copy of the text takes nothing back
  assert.equal(w.tabs.shares.waits('a'), 0);
  assert.equal(await w.picks.giveBack(held(draft.chip)), false);
  assert.deepEqual(w.ids('a'), [draft.id]);
});

test('CM-Z67: a message takes the tabs it names and no other: not a second window’s, not for an agent’s words', async (t) => {
  const w = await world(t);
  const [one, two, theirs] = [await w.share('one', HOME), await w.share('two', HOME), await w.share('theirs', OTHER)];
  assert.equal(await w.send(`Read ${one.chip}`, false), `Read ${plain('one')}`, 'not written by the user');
  assert.deepEqual([w.ids(HOME), w.ids('a')], [[one.id, two.id], []]);
  await w.send(`Read ${one.chip} and [mail](https://example.org/mail)`);
  assert.deepEqual([w.ids(HOME), w.ids(OTHER), w.ids('a')], [[two.id], [theirs.id], [one.id]]);
  // the same draft goes on: its other tab still goes with the message that names it, here two at once
  const three = await w.share('three', HOME);
  await w.send(`Compare ${two.chip} with ${three.chip}`);
  assert.deepEqual([w.ids(HOME), w.ids(OTHER), w.ids('a')], [[], [theirs.id], [one.id, two.id, three.id].sort()]);
});

test('CM-Z67: a chat that can’t take the tab leaves it the user’s, and the message goes with its title and address', async (t) => {
  const w = await world(t);
  // the user switched to a harness with its own way into Chrome, or to a machine, after the pick
  for (const plans of [{ snapshot: () => ({ plan: { bu: 'claude-in-chrome' } }) }, { snapshot: () => null }, undefined]) {
    const { controllerPlans } = w.live;
    const draft = await w.share('draft', HOME);
    w.live.controllerPlans = plans;
    assert.equal(await w.send(`Read ${draft.chip}`), `Read ${plain('draft')}`);
    assert.deepEqual([owner(w, draft.id), group(w, draft.id), w.ids(HOME), w.ids('a')], [null, null, [], []]);
    w.live.controllerPlans = controllerPlans;
  }
  // the page went somewhere no agent may go
  const moved = await w.share('moved', HOME);
  w.chrome.tabsById.get(moved.id).url = 'chrome://settings/';
  assert.equal(await w.send(`Read ${moved.chip}`), `Read ${plain('moved')}`);
  assert.deepEqual([owner(w, moved.id), group(w, moved.id)], [null, null]);
});

test('CM-Z67: a task the cloud took leaves its tab on this Mac, the user’s again; one it did not take keeps it', async (t) => {
  const w = await world(t);
  const [draft, other] = [await w.share('draft', HOME), await w.share('other', HOME)];
  const handlers = new Map<string, any>();
  const prompts: string[] = [];
  const answers = ['Not signed in', 'Created task_1', 'Created task_2'];
  registerAccounts(
    { handle: (name: string, fn: any) => handlers.set(name, fn) },
    {
      live: w.live,
      handle: () => undefined,
      createDictation: () => ({}),
      findCodexBinary: async () => 'codex',
      spawnArgs: (_bin: string, args: string[]) => [args],
      run: async (args: string[]) => (prompts.push(args.at(-1)!), { ok: true, stdout: answers.shift(), stderr: '' }),
    },
  );
  const task = (text: string) => handlers.get('cloud:exec')({}, 'env', text);
  const text = `Read ${draft.chip} and [mail](https://example.org/mail)`;
  assert.equal((await task(text)).ok, false);
  await turn();
  assert.deepEqual(w.ids(HOME), [draft.id, other.id]);
  assert.equal((await task(text)).ok, true);
  assert.deepEqual(prompts, Array(2).fill(`Read ${plain('draft')} and [mail](https://example.org/mail)`));
  await waitFor(() => owner(w, draft.id) === null, 'the tab to go back');
  assert.deepEqual([group(w, draft.id), w.ids(HOME)], [null, [other.id]]);
  // with Chrome control off there is nothing to give back
  w.live.chromeRelay = null;
  clearIgnored();
  assert.equal((await task(other.chip)).ok, true);
  await turn();
  assert.deepEqual(recentIgnored(), [], 'and nothing goes wrong unseen');
  assert.deepEqual(w.ids(HOME), [other.id]);
});

test('CM-Z67: a message sent while the extension’s worker restarts waits for it, and starts no Chrome the user quit', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const w = await world(t);
  const { connect } = w.relay;
  const refuse = async () => assert.fail('asking for the connection opens a page, and so starts Chrome');
  const one = await w.share('one', HOME);
  const back = await away(w);
  w.relay.connect = refuse;
  let text = '';
  const sending = w.send(`Read ${one.chip}`).then((x) => (text = x));
  await turn();
  assert.equal(text, '');
  w.relay.connect = connect;
  await back();
  await sending;
  assert.deepEqual([w.ids(HOME), w.ids('a')], [[], [one.id]]);
  assert.equal(held(text), w.tabs.list('a')[0].id);
  // away for longer than a message waits: it goes with the title and address, and the tab joins the chat once the extension is back
  const two = await w.share('two', HOME);
  const later = await away(w);
  w.relay.connect = refuse;
  const late = w.send(`Read ${two.chip}`);
  await turn();
  t.mock.timers.tick(HAND_OVER_MS);
  assert.equal(await late, `Read ${plain('two')}`);
  w.relay.connect = connect;
  await later();
  await waitFor(() => w.ids('a').includes(two.id), 'the late tab');
  assert.deepEqual(w.ids(HOME), []);
  // a Chrome that quit has no session and no tab of before: nothing is left of the pick once it runs again
  const three = await w.share('three', HOME);
  const reopened = await away(w);
  const gone = w.send(`Read ${three.chip}`);
  await turn();
  t.mock.timers.tick(HAND_OVER_MS);
  assert.equal(await gone, `Read ${plain('three')}`);
  w.chrome.tabsById.delete(three.id);
  await reopened();
  await waitFor(() => !w.ids(HOME).length, 'the draft to end');
  assert.ok(!w.ids('a').includes(three.id));
});

test('CM-Z67: a message waits for Chrome a few seconds, not for as long as a command may take', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const w = await world(t);
  const [one, two] = [await w.share('one', HOME), await w.share('two', HOME)];
  const link = w.relay.link('a');
  const { send } = link;
  // a command's real limit (chromeRelay.cjs)
  link.commandMs = 20_000;
  let answer: (() => void) | undefined;
  link.send = (...args: any[]) => new Promise((done) => (answer = () => done(send.apply(link, args))));
  let text = '';
  const sending = w.send(`Read ${one.chip} and ${two.chip}`).then((x) => (text = x));
  await waitFor(() => answer, 'the hand-over');
  t.mock.timers.tick(HAND_OVER_MS - 1);
  await new Promise((r) => setImmediate(r));
  assert.equal(text, '');
  t.mock.timers.tick(1);
  await sending;
  assert.equal(text, `Read ${plain('one')} and ${plain('two')}`);
  // Chrome gets to it after all: the chat has the tabs its message named
  link.send = send;
  answer!();
  await waitFor(() => w.ids('a').length === 2, 'the late tabs');
  assert.deepEqual([w.ids(HOME), w.ids('a')], [[], [one.id, two.id]]);
  // the user closes the second tab while the first is on its way: the message goes with the one that is there
  const [three, four] = [await w.share('three', HOME), await w.share('four', HOME)];
  link.send = (...args: any[]) => (w.sessions.onTabRemoved(four.id), send.apply(link, args));
  clearIgnored();
  text = await w.send(`Read ${three.chip} and ${four.chip}`);
  assert.equal(text, `Read ${three.chip.replace(/held=\w+/, `held=${w.tabs.list('a').at(-1).id}`)} and ${plain('four')}`);
  assert.deepEqual([w.ids(HOME), w.ids('a')], [[], [one.id, two.id, three.id]]);
  assert.deepEqual(recentIgnored(), []);
});

test('CM-Z67: only a new chat’s draft gives a tab this way, and only one it has', async (t) => {
  const w = await world(t);
  const draft = await w.share('draft', HOME);
  const own = await w.share('own');
  const free = w.tab('free');
  const link = await w.relay.connect('b');
  const take = (id: number, from: unknown) => link.send('session.adopt', [{ id, from, deadline: Date.now() + 1000 }]);
  await assert.rejects(take(own.id, 'a'), /not held for a new chat any more/, 'a chat’s own tab');
  await assert.rejects(take(free.id, HOME), /not held for a new chat any more/, 'a tab nobody shared');
  await assert.rejects(take(draft.id, OTHER), /not held for a new chat any more/);
  assert.deepEqual([w.ids(HOME), w.ids('a'), w.ids('b')], [[draft.id], [own.id], []]);
});

test('CM-Z68: a tab goes back when its chip does: it alone, whatever else the chat has or does', async (t) => {
  const w = await world(t);
  const [keep, back] = [await w.share('keep'), await w.share('back')];
  w.tabs.busy = () => true;
  assert.equal(await w.picks.giveBack(held(back.chip)), true);
  assert.deepEqual([owner(w, back.id), group(w, back.id), w.ids('a')], [null, null, [keep.id]]);
  assert.ok(w.chrome.tabsById.has(back.id), 'it stays open: it is the user’s');
  assert.equal(group(w, keep.id), 'a');
  assert.equal(await w.picks.giveBack(held(back.chip)), false, 'once');
  assert.equal(await w.send(`Read ${back.chip}`), `Read ${plain('back')}`);
  // the user can pick it again
  const answer = w.picks.pick('a');
  await until(() => pageOf(w) && pages(w).length);
  await pick(w, { id: back.id });
  assert.equal((await answer).tab.id, back.id);
  // for a new chat too, and one that closed as its chip went is no error
  const fresh = await w.share('fresh', HOME);
  assert.equal(await w.picks.giveBack(held(fresh.chip)), true);
  assert.deepEqual([owner(w, fresh.id), group(w, fresh.id)], [null, null]);
  const closed = await w.share('closed', HOME);
  const { send } = w.relay.link(HOME);
  w.relay.link(HOME).send = function (method: string, ...rest: any[]) {
    if (method === 'session.release') w.sessions.onTabRemoved(closed.id);
    return send.call(this, method, ...rest);
  };
  assert.equal(await w.picks.giveBack(held(closed.chip)), true);
  assert.deepEqual(w.ids(HOME), []);
  w.live.chromeRelay = null;
  assert.equal(await w.picks.giveBack(held(keep.chip)), false, 'Chrome control went off');
});

test('CM-Z68: the extension before it lets go of the whole chat when the tab is all it has, and nothing goes on in it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const w = await world(t, NOW.slice(0, 3));
  assert.deepEqual(await w.picks.pick(null, 'claude', HOME), { later: true }, 'a new chat picks once its message is sent');
  const only = await w.share('only');
  assert.equal(await w.picks.giveBack(held(only.chip)), true);
  assert.deepEqual([owner(w, only.id), group(w, only.id), w.relay.link('a')], [null, null, null]);
  // with a turn running, a page open for another pick, or another tab, the chat keeps it until it lets go of all
  for (const wait of ['turn', 'pick', 'tab']) {
    const back = await w.share('back');
    let open: any;
    if (wait === 'turn') w.tabs.busy = () => true;
    if (wait === 'pick') {
      open = w.picks.pick('a');
      await waitFor(() => pages(w).length, 'the page that asks');
    }
    const other = wait === 'tab' ? await w.share('other') : null;
    assert.equal(await w.picks.giveBack(held(back.chip)), true, wait);
    assert.ok(w.ids('a').includes(back.id), wait);
    w.tabs.busy = () => false;
    if (open) {
      assert.equal(pages(w).length, 1, 'the page the user is picking on stays');
      w.picks.cancel('a');
      await open;
    }
    if (other) await w.send(`Read ${other.chip}`);
    await w.tabs.turnEnded('a');
    t.mock.timers.tick(CHAT_IDLE_MS);
    assert.deepEqual(w.ids('a'), [], wait);
  }
});

test('CM-Z67: the extension’s worker restarts between the pick and the message, another pick or the chip’s end: none loses the tab', async (t) => {
  const w = await world(t);
  const restart = async () => (await away(w))();
  const sent = await w.share('sent', HOME);
  await restart();
  const more = await w.share('more', HOME);
  assert.deepEqual([w.ids(HOME), owner(w, sent.id)], [[sent.id, more.id], HOME], 'the next pick ends nothing of the first');
  await restart();
  await w.send(`Compare ${sent.chip} with ${more.chip}`);
  assert.deepEqual([owner(w, sent.id), group(w, sent.id), w.ids(HOME), w.ids('a')], ['a', 'a', [], [sent.id, more.id]]);
  const back = await w.share('back', HOME);
  await restart();
  assert.equal(await w.picks.giveBack(held(back.chip)), true);
  assert.deepEqual([owner(w, back.id), group(w, back.id), w.ids(HOME)], [null, null, []]);
});

test('CM-Z68: a chip that goes while the extension is away gives its tab back once it is there again', async (t) => {
  const w = await world(t);
  const [keep, one, two] = [await w.share('keep', HOME), await w.share('one', HOME), await w.share('two', HOME)];
  const back = await away(w);
  const { connect } = w.relay;
  w.relay.connect = async () => assert.fail('asking for the connection opens a page, and so starts Chrome');
  assert.deepEqual([await w.picks.giveBack(held(one.chip)), await w.picks.giveBack(held(two.chip))], [true, true]);
  w.relay.connect = connect;
  await back();
  await waitFor(() => w.ids(HOME).length === 1, 'the two tabs to go back');
  assert.deepEqual([w.ids(HOME), owner(w, one.id), group(w, one.id), group(w, two.id)], [[keep.id], null, null, null]);
});

test('CM-Z68: a message no harness took waits with its tabs, and gives them back when it is deleted; one that was taken does not', async (t) => {
  const w = await world(t);
  const [first, second] = [await w.share('first', HOME), await w.share('second', HOME)];
  const message = (chip: string) => ({ id: chip, text: `Read ${chip}`, attachments: [], opts: { human: true } });
  // the real controller, with no harness behind the kit's chat: the start fails and the message is back in the queue
  const receipt = await w.controller.send('a', message(first.chip), null, true);
  const [queued] = w.controller.state.get('a').queue;
  assert.deepEqual([receipt.action, w.ids('a'), queued.id], ['queued', [first.id], first.chip]);
  assert.ok(receipt.error);
  assert.ok(w.tabs.shares.waits('a') > CHAT_IDLE_MS, 'for as long as before');
  assert.equal(await w.picks.giveBack(held(queued.text)), true);
  assert.deepEqual([owner(w, first.id), group(w, first.id), w.ids('a')], [null, null, []]);
  // the harness takes this one: the tab is the chat's from then on
  const item = message(second.chip);
  await w.controller.beforeDispatch({ chatId: 'a', kind: 'turn', item });
  await w.controller.onDispatchResult({ chatId: 'a', kind: 'turn', item, result: { started: true } });
  assert.equal(await w.picks.giveBack(held(item.text)), false);
  assert.deepEqual([w.ids('a'), w.tabs.shares.waits('a')], [[second.id], 0]);
  // a start refused before anything was asked of the harness has nothing to put back
  await w.controller.onDispatchResult({ chatId: 'a', item, result: { started: false } });
  assert.equal(w.tabs.shares.waits('a'), 0);
  // the worker restarted after a pick, and the next one opened the chat's connection again: its tabs have other ids here, which a message names from then on
  const third = await w.share('third');
  await (await away(w))();
  const fourth = await w.share('fourth');
  await w.controller.send('a', message(third.chip), null, true);
  const { text } = w.controller.state.get('a').queue.find((q: any) => q.id === third.chip);
  assert.notEqual(held(text), held(third.chip));
  assert.equal(await w.picks.giveBack(held(text)), true);
  assert.deepEqual([owner(w, third.id), w.ids('a')], [null, [second.id, fourth.id]]);
});

test('CM-Z67: what a run of the app that crashed held for a window is the user’s again at its next pick', async (t) => {
  const w = await world(t);
  const old = w.tab('old');
  await w.sessions.open(HOME, { receipts: true });
  await w.shares.handle({ chat: HOME, id: 1, method: 'share.ask', params: [{ request: 'before' }] }, () => undefined);
  await pick(w, old);
  const [{ params }] = w.messages.filter((m: any) => m.method === 'share.answered');
  await w.sessions.command(HOME, 'session.adopt', [params[0]], undefined, undefined, true);
  await until(() => !pages(w).length);
  assert.deepEqual([owner(w, old.id), w.ids(HOME)], [HOME, []], 'the extension kept it, and this run of the app knows nothing of it');
  const answer = w.picks.pick(null, 'claude', HOME);
  await until(() => pageOf(w) && pages(w).length);
  const state: any = await w.shares.page({ type: 'shareState' }, w.speaker());
  assert.ok(
    state.tabs.some((x: any) => x.id === old.id),
    'the page lists it',
  );
  await pick(w, old);
  assert.equal((await answer).tab.id, old.id);
  // a second pick of the same draft ends nothing of the first
  await w.share('more', HOME);
  assert.equal(w.ids(HOME).length, 2);
});

test('CM-Z67: a new chat’s pick is called off, comes forward and ends after an hour as a chat’s does', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const w = await world(t);
  const draft = await w.share('draft', HOME);
  const answer = w.picks.pick(null, 'codex', HOME);
  await waitFor(() => pages(w).length, 'the page that asks');
  assert.deepEqual(await w.picks.pick(null, 'codex', HOME), { open: true });
  assert.equal(pages(w).length, 1);
  assert.deepEqual([w.picks.cancel(OTHER), w.picks.cancel(HOME)], [false, true]);
  assert.deepEqual(await answer, {});
  t.mock.timers.tick(PICKED_MS - 1);
  assert.deepEqual(w.ids(HOME), [draft.id]);
  t.mock.timers.tick(1);
  assert.deepEqual([w.ids(HOME), w.relay.link(HOME)], [[], null]);
  assert.equal(await w.send(`Read ${draft.chip}`), `Read ${plain('draft')}`);
});
