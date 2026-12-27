// The Bots page when the owner acts on an item and when a call is refused: an item or a suggestion the bot could not be told of says why, an opened item shows its whole title and who wrote each comment, a room says who is paused or was not reached, and no refused button is left without a word.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import './support/dom.ts';
import { click, byText, type, flush, press } from './support/shell-chrome-kit.ts';
import { bot, item, mopilotAccount, ok, openBots, navigations, stubBotsPage, toasts } from './support/botsPage.ts';

stubBotsPage(mock);

const lastToast = () => String(toasts.at(-1)?.[0]);
/** The page reads its bots again, as after main says they changed. */
const refreshed = async () => {
  const { refreshMolly } = await import('../src/components/bots/useMolly.ts');
  await act(async () => void (await refreshMolly()));
};
const refuse = (message: string) => async () => Promise.reject(new Error(message));

test('an item the bot was told of says nothing; one it could not be told of says why, and stays', async (t) => {
  let answer: any = item();
  const { view, root } = await openBots(t, ok(bot()), { itemAdd: async () => answer });
  const open = async () => {
    await click(byText(root, 'New item'));
    await type(root.querySelector('#bot-item-title'), 'Fix it');
    await click(byText(root, 'Open item'));
    await flush();
  };
  await open();
  assert.deepEqual(toasts, []);
  answer = item({ status: 'planned', notStarted: "The bot's agent is signed out." });
  await open();
  assert.deepEqual(toasts, [["Molly has not started on it. The bot's agent is signed out.", 'error']]);
  await view.unmount();
});

test('a suggestion started tells the bot, says why when it could not, and a refused start is shown', async (t) => {
  let start: () => Promise<any> = async () => item();
  const b = bot({ suggestions: [{ id: 's1', text: 'Try the flaky test', createdAt: 1 }] as any });
  const { view, root } = await openBots(t, ok(b), { suggestStart: () => start() });
  await click(byText(root, 'Start'));
  await flush();
  assert.deepEqual(toasts, []);
  start = async () => item({ notStarted: "The bot's agent is out of usage." });
  await click(byText(root, 'Start'));
  await flush();
  assert.match(lastToast(), /has not started on it\. The bot's agent is out of usage\./);
  start = refuse('locked');
  await click(byText(root, 'Start'));
  await flush();
  assert.match(lastToast(), /Could not start it/);
  await view.unmount();
});

test('an opened item shows its whole title, its words as Markdown and who wrote each comment', async (t) => {
  const events: any[] = [
    { id: 1, kind: 'comment', actor: 'owner', data: { text: 'Start with the **page**' }, at: 2 },
    { id: 2, kind: 'comment', actor: 'bot', data: { text: 'On it' }, at: 3 },
    { id: 3, kind: 'comment', actor: 'outside', data: { text: 'Same here' }, at: 4 },
  ];
  const b = bot({ items: [item({ description: '- one\n- two', events })] });
  const { view, root, text } = await openBots(t, ok(b));
  const title = () => root.querySelector('[class*=itemTitle]')!;
  assert.equal(title().getAttribute('title'), 'Fix it', 'a closed row may cut it, so it is on hover');
  await click(byText(root, 'Fix it'));
  assert.equal(title().getAttribute('title'), null);
  assert.match(title().className, /itemTitleOpen/);
  assert.deepEqual(
    [...root.querySelectorAll('.md')].map((n) => n.textContent),
    ['- one\n- two', 'Start with the **page**', 'On it', 'Same here'],
  );
  assert.match(text(), /You.*Start with[^]*Molly.*On it[^]*Someone outside.*Same here/);
  await view.unmount();
});

test('a refused answer keeps what was typed and is sent again with Enter', async (t) => {
  let say = refuse("The bot's agent is signed out.") as (...a: any[]) => Promise<any>;
  const asks = item({ status: 'needs_you', ask: { text: 'Which?', options: ['A'], recommended: null } });
  const { view, root, native } = await openBots(t, ok(bot({ items: [asks] })), { itemSay: (...a: any[]) => say(...a) });
  await click(byText(root, 'Fix it'));
  const box = () => root.querySelector<HTMLInputElement>('input[aria-label="Answer in your own words"]')!;
  await type(box(), 'B, please');
  await press(box(), 'Enter');
  await flush();
  assert.match(lastToast(), /Could not send your answer.*signed out/s);
  assert.equal(box().value, 'B, please');
  say = async () => item();
  await press(box(), 'Enter');
  await flush();
  assert.equal(box().value, '');
  assert.equal(native.callsTo('molly.itemSay').length, 2);
  await view.unmount();
});

test('an item that moves to another group stays open with what was typed on it, and its question reads as Markdown', async (t) => {
  let items = [
    item({ status: 'needs_you', ask: { text: 'Publish **now**?', options: ['Now'], recommended: null } }),
    item({ uid: 'i2', number: 2, title: 'Later' }),
  ];
  const state = () => ok(bot({ items }));
  const { view, root, text } = await openBots(t, state(), { state: async () => state() });
  await click(byText(root, 'Fix it'));
  assert.equal(root.querySelector('.md')?.textContent, 'Publish **now**?');
  await type(root.querySelector('input[aria-label="Answer in your own words"]'), 'And tell Sam');
  const order = () =>
    [...root.querySelectorAll('[class*=sidebarHead], section[aria-label^=Item]')].map((n) => n.getAttribute('aria-label') ?? n.textContent);
  assert.deepEqual(order(), ['Needs you', 'Item 1: Fix it', 'In progress', 'Item 2: Later']);
  // answered: it goes on under In progress, where the owner still sees it
  items = [
    item({ events: [{ id: 1, kind: 'comment', actor: 'owner', data: { text: 'Now' }, at: 2 }] as any }),
    item({ uid: 'i2', number: 2, title: 'Later' }),
  ];
  await refreshed();
  assert.deepEqual(order(), ['In progress', 'Item 1: Fix it', 'Item 2: Later']);
  assert.equal(root.querySelector<HTMLInputElement>('input[aria-label="Comment on this item"]')!.value, 'And tell Sam');
  assert.match(text(), /You.*Now/);
  await view.unmount();
});

test('Activity names who wrote a comment and says that a paused bot’s reminders wait', async (t) => {
  const wait: any = { id: 'w1', kind: 'time', ref: null, dueAt: Date.now() + 60_000, prompt: 'Check CI', spec: {} };
  const activity: any[] = [
    { id: 1, number: 1, title: 'Fix it', kind: 'comment', actor: 'owner', data: { text: 'Go on' }, at: 1 },
    { id: 2, number: 1, title: 'Fix it', kind: 'link', actor: 'bot', data: { kind: 'session', ref: '01a2' }, at: 2 },
  ];
  const { view, text } = await openBots(t, ok(bot({ paused: true, waits: [wait], activity })), {}, { name: 'bots', tab: 'activity' });
  assert.match(text(), /These wait until you resume it/);
  assert.match(text(), /You · [^]*Go on/);
  assert.match(text(), /Linked a worker chat/);
  assert.doesNotMatch(text(), /01a2/);
  await view.unmount();
  const running = await openBots(t, ok(bot({ waits: [wait] })), {}, { name: 'bots', tab: 'activity' });
  assert.match(running.text(), /What the bot promised to bring back/);
  await running.view.unmount();
});

test('a room says who is paused and who was not reached, with a way to that chat', async (t) => {
  const group: any = {
    id: 'g1',
    name: 'Ship',
    replies: 'all',
    members: [
      { botId: 'b1', name: 'Molly', chatId: 'c1' },
      { botId: 'b2', name: 'Scout', chatId: null },
    ],
    messages: [{ id: 1, author: 'owner', text: 'Plan **it**', at: 1, paused: false }],
    held: [],
    items: [],
    listening: [
      { botId: 'b1', name: 'Molly', chatId: 'c1', state: 'missed', cause: "The bot's agent is signed out." },
      { botId: 'b2', name: 'Scout', chatId: null, state: 'paused', cause: null },
    ],
  };
  const state: any = { ...ok(bot(), bot({ id: 'b2', name: 'Scout', slug: 'scout' })), groups: [group] };
  const { view, root, text } = await openBots(t, state, {}, { name: 'bots', groupId: 'g1' });
  assert.match(text(), /Molly was not reached\. The bot's agent is signed out\./);
  assert.match(text(), /Scout is paused/);
  assert.equal(root.querySelector('.md')!.textContent, 'Plan **it**');
  await click(byText(root, 'Open'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'c1' });
  await view.unmount();
});

test('a refused change of memory or SOUL.md says so and leaves the page as it was', async (t) => {
  const b = bot({
    memoryLines: 2,
    memoryHistory: [{ id: 1, action: 'forget', fact: 'Old', at: 1, undoneAt: null }] as any,
  });
  const failing = { memoryForget: refuse('locked'), memoryUndo: refuse('locked'), soulUpdate: refuse('locked') };
  const { view, root, text } = await openBots(t, ok(b), failing, { name: 'bots', tab: 'memory' });
  assert.match(text(), /2 lines loaded/);
  await click(byText(root, 'Forget'));
  await flush();
  assert.match(lastToast(), /Could not forget that line/);
  await click(byText(root, 'Undo'));
  await flush();
  assert.match(lastToast(), /Could not undo that/);
  await type(root.querySelector('textarea[aria-label="SOUL.md"]'), 'New words');
  await click(byText(root, 'Save SOUL.md'));
  await flush();
  assert.match(lastToast(), /Could not save SOUL\.md/);
  assert.equal(root.querySelector<HTMLTextAreaElement>('textarea[aria-label="SOUL.md"]')!.value, 'New words');
  assert.doesNotMatch(text(), /Saved\./);
  await view.unmount();
  const one = await openBots(t, ok(bot()), {}, { name: 'bots', tab: 'memory' });
  assert.match(one.text(), /1 line loaded/);
  await one.view.unmount();
});

test('saving SOUL.md says so, and a rewrite by the bot keeps what the owner is typing', async (t) => {
  const state: any = ok(bot({ soul: 'Old words' }));
  const { view, root, text } = await openBots(t, state, { soulUpdate: async () => true }, { name: 'bots', tab: 'memory' });
  const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="SOUL.md"]')!;
  const write = async (soul: string) => {
    state.bots[0] = { ...state.bots[0], soul };
    await refreshed();
  };
  await write('The bot wrote this');
  assert.equal(box().value, 'The bot wrote this', 'an untouched box follows it');
  await type(box(), 'Mine');
  await click(byText(root, 'Save SOUL.md'));
  await write('Mine\n'); // as main writes it
  await flush();
  assert.match(text(), /Saved\./, 'the note outlives the reread');
  assert.equal((byText(root, 'Save SOUL.md') as HTMLButtonElement).disabled, true, 'nothing left to save');
  await write('Rewritten after the save\n');
  assert.equal(box().value, 'Rewritten after the save\n', 'a saved box follows the bot again');
  await type(box(), 'Mine, half typed');
  await write('The bot wrote again');
  assert.equal(box().value, 'Mine, half typed');
  assert.match(text(), /It changed this since you started editing\./);
  assert.doesNotMatch(text(), /Saved\./, 'what is in the box is not saved');
  await click(byText(root, 'Load the new text'));
  assert.equal(box().value, 'The bot wrote again');
  assert.doesNotMatch(text(), /It changed this/);
  await view.unmount();
});

test('words typed while a save is on its way are not called saved, and main taking the save is not the bot rewriting', async (t) => {
  const state: any = ok(bot({ soul: 'Old words' }));
  let took: (v: boolean) => void = () => {};
  const soulUpdate = () => new Promise<boolean>((resolve) => (took = resolve));
  const { view, root, text } = await openBots(t, state, { soulUpdate }, { name: 'bots', tab: 'memory' });
  const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="SOUL.md"]')!;
  await type(box(), 'A');
  await click(byText(root, 'Save SOUL.md'));
  await type(box(), 'AB');
  state.bots[0] = { ...state.bots[0], soul: 'A\n' };
  await refreshed();
  took(true);
  await flush();
  assert.equal(box().value, 'AB');
  assert.doesNotMatch(text(), /Saved\.|It changed this/);
  await view.unmount();
});

test('with a damaged store, a copy that cannot be shown and a start again that fails are said, and the page stays', async (t) => {
  const state: any = { ok: false, error: { code: 'damaged', message: 'Your bots could not be read. A copy was kept.' } };
  const { view, root } = await openBots(t, state, { revealCopy: refuse('gone'), acknowledge: refuse('locked') }, { name: 'bots' });
  await click(byText(root, 'Show the copy'));
  await flush();
  assert.match(lastToast(), /Could not show the copy/);
  await click(byText(root, 'Start again'));
  await flush();
  assert.match(lastToast(), /Could not start again/);
  assert.deepEqual(navigations, []);
  await view.unmount();
});

test('Settings says what Pause holds back, and a bot named with an emoji keeps it whole in its mark', async (t) => {
  const { view, text } = await openBots(t, ok(bot({ name: '🦊 Fox' })), {}, { name: 'bots', tab: 'settings' });
  assert.match(text(), /Its reminders, schedules and runs wait until you resume\./);
  assert.match(view.host.querySelector('[class*=avatar]')!.textContent ?? '', /^🦊$/u);
  await view.unmount();
  const paused = await openBots(t, ok(bot({ paused: true })), {}, { name: 'bots', tab: 'settings' });
  assert.match(paused.text(), /Its reminders, schedules and runs start again\./);
  await paused.view.unmount();
});

test('signed out of MoPilot, webhooks offer the sign-in where Make would be', async (t) => {
  t.after(() => Object.assign(mopilotAccount, { signedIn: true, signingIn: false }));
  Object.assign(mopilotAccount, { signedIn: false });
  const { view, root, native } = await openBots(t, ok(bot()), {}, { name: 'bots', tab: 'settings' });
  const calls: string[] = [];
  let answer: { ok: boolean; error?: string } = { ok: false, error: 'No browser opened' };
  native.mopilot = {
    signIn: async () => (calls.push('in'), answer),
    cancelSignIn: async () => calls.push('cancel'),
  } as never;
  assert.ok(!root.textContent?.includes('Make a webhook'));
  await click(byText(root, 'Sign in'));
  await flush();
  assert.match(lastToast(), /Could not sign in: No browser opened/);

  answer = { ok: true };
  Object.assign(mopilotAccount, { signingIn: true });
  await view.unmount();
  const again = await openBots(t, ok(bot()), {}, { name: 'bots', tab: 'settings' });
  again.native.mopilot = { cancelSignIn: async () => calls.push('cancel') } as never;
  assert.ok(again.root.textContent?.includes('Finish in your browser…'));
  await click(byText(again.root, 'Cancel'));
  assert.deepEqual(calls, ['in', 'cancel']);
});

test('signed in, Make a webhook sends its name and prompt, and shows the URL', async (t) => {
  const made: unknown[] = [];
  const hookCreate = async (...sent: unknown[]) => (made.push(sent), { ok: true, url: 'https://hooks.example.test/h/abc' });
  const { view, root, text } = await openBots(t, ok(bot()), { hookCreate }, { name: 'bots', tab: 'settings' });
  const make = byText(root, 'Make a webhook') as HTMLButtonElement;
  assert.equal(make.disabled, true, 'nothing to do yet');
  await type(root.querySelector('#bot-hook-name') as HTMLInputElement, 'Deploys');
  await type(root.querySelector('#bot-hook-prompt') as HTMLInputElement, 'Read the log');
  await click(make);
  await flush();
  assert.deepEqual(made, [[bot().id, { name: 'Deploys', prompt: 'Read the log' }]]);
  assert.match(text(), /https:\/\/hooks\.example\.test\/h\/abc/);
  await view.unmount();
});
