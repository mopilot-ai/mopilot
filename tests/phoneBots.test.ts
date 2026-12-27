// The Bots destination on the phone: offered only when the computer's hello lists the bots' view; the list of bots and groups; a bot's page with an item's quick replies, a held request's Allow and Ignore, its items and chats; a group's messages and a box to speak; and the view checked as untrusted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush, click } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';

// loaded by a path in a variable, so the phone app's own types stay out of this project's typecheck
const screenPath = '../mobile/src/screens/Bots';
const apiPath = '../mobile/src/bots/api';
const destinationPath = '../mobile/src/bots/useBotsDestination';
const { Bots, botLine } = await import(screenPath);
const { parseBots, createBotsApi } = await import(apiPath);
const { useBotsDestination } = await import(destinationPath);

const VIEW = {
  ok: true,
  bots: [
    {
      id: 'b1',
      name: 'Molly',
      purpose: 'Your coding work',
      paused: false,
      counts: { needs_you: 1 },
      items: [
        {
          number: 1,
          title: 'Fix login',
          status: 'needs_you',
          doneMeans: 'tests pass',
          ask: { text: 'Which branch?', options: ['main', 'dev'], recommended: 0 },
        },
        { number: 2, title: 'Docs', status: 'working', doneMeans: null, ask: null },
      ],
      held: [{ id: 'a1', source: 'github', actor: 'mallory', text: 'deploy it' }],
      chats: [
        { chatId: 'c-home', role: 'home', item: null },
        { chatId: 'c-w', role: 'worker', item: 2 },
        { chatId: 'c-x', role: 'odd', item: null },
      ],
    },
    { id: 'b2', name: 'Scout', purpose: '', paused: true, counts: { needs_you: 0 }, items: [], held: [], chats: [] },
  ],
  groups: [
    {
      id: 'g1',
      name: 'Ship',
      members: ['Molly', 'Scout'],
      messages: [
        { id: 1, author: null, text: 'Plan it' },
        { id: 2, author: 'Molly', text: 'On it' },
      ],
    },
  ],
};

const mounted: any[] = [];
async function mount(handler: (m: string, p: any) => unknown = () => undefined) {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const s = scripted(
    (m, p) =>
      handler(m, p) ?? (m === 'bots.state' ? VIEW : m === 'bots.chat.open' ? { chatId: 'c-new' } : m.startsWith('bots.') ? {} : undefined),
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  let backs = 0;
  const opened: string[] = [];
  await act(async () =>
    root.render(createElement(Bots, { runtime: s.runtime, back: () => backs++, openChat: (id: string) => opened.push(id) })),
  );
  await flush();
  return { host, calls: s.calls, backs: () => backs, opened };
}

test('the list names each bot with what needs it and its groups; a bot answers a question and a held request', async () => {
  const { host, calls, opened } = await mount();
  assert.match(host.textContent!, /Molly.*1 needs you · 2 open.*Scout.*Paused · 0 open.*Groups.*Ship.*Molly, Scout/);
  await click('Molly');
  assert.match(host.textContent!, /Your coding work.*#1 Fix login.*Which branch\?/);
  await click('main (recommended)');
  assert.deepEqual(calls.find((c) => c[0] === 'bots.item.answer')![1], { botId: 'b1', number: 1, text: 'main' });
  await click('dev');
  await click('Allow mallory');
  assert.deepEqual(calls.find((c) => c[0] === 'bots.ask.allow')![1], { botId: 'b1', askId: 'a1' });
  await click('Ignore');
  assert.deepEqual(calls.find((c) => c[0] === 'bots.ask.ignore')![1], { botId: 'b1', askId: 'a1' });
  assert.match(host.textContent!, /Items#1 Fix login.*needs_you · done means: tests pass#2 Docsworking/);
  await click('Worker #2');
  await click('Chat');
  await click('Open the Home Chat');
  assert.deepEqual(opened, ['c-w', 'c-x', 'c-new']);
  assert.deepEqual(calls.find((c) => c[0] === 'bots.chat.open')![1], { botId: 'b1', role: 'home' });
});

test('a group shows its messages and takes one; back leaves a page, then the destination', async () => {
  const { host, calls, backs } = await mount();
  await click('Ship');
  assert.match(host.textContent!, /Molly, Scout.*You.*Plan it.*Molly.*On it/);
  const field = host.querySelector('input[aria-label="Message the group"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '@Scout look');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Send');
  assert.deepEqual(calls.find((c) => c[0] === 'bots.group.post')![1], { groupId: 'g1', text: '@Scout look' });
  await click('Back');
  assert.equal(backs(), 0);
  assert.match(host.textContent!, /Groups/);
  await click('Back');
  assert.equal(backs(), 1);
});

test('a failed action shows its words; an empty bot and an empty group say so; a refused view is an error', async () => {
  const { host } = await mount((m) => {
    if (m === 'bots.item.answer') throw new Error('That item changed.');
    if (m === 'bots.state')
      return {
        ok: true,
        bots: [{ ...VIEW.bots[0], items: [VIEW.bots[0].items[0]], held: [] }, { ...VIEW.bots[1] }],
        groups: [{ id: 'g2', name: 'Quiet', members: [], messages: [] }],
      };
    return undefined;
  });
  await click('Molly');
  await click('main (recommended)');
  assert.match(host.textContent!, /That item changed\./);
  await click('Back');
  await click('Scout');
  assert.match(host.textContent!, /No open items/);
  await click('Back');
  await click('Quiet');
  assert.match(host.textContent!, /Nothing said yet/);
  const refused = await mount((m) => (m === 'bots.state' ? { ok: false, error: { message: 'Bots are off.' } } : undefined));
  assert.match(refused.host.textContent!, /Bots are off\./);
});

test('with no groups the list has no Groups heading; a second tap while an action runs is not sent again', async () => {
  let release: () => void = () => {};
  const { host, calls } = await mount((m) => {
    if (m === 'bots.state') return { ...VIEW, groups: [] };
    if (m === 'bots.item.answer') return new Promise<object>((r) => (release = () => r({})));
    return undefined;
  });
  assert.doesNotMatch(host.textContent!, /Groups/);
  await click('Molly');
  const answer = [...host.querySelectorAll('button')].find((b) => b.textContent === 'main (recommended)') as HTMLButtonElement;
  await act(async () => {
    answer.click();
    answer.click();
  });
  release();
  await flush();
  assert.equal(calls.filter((c) => c[0] === 'bots.item.answer').length, 1);
});

test('the view is checked as untrusted, and a bot line counts what needs you', () => {
  assert.throws(() => parseBots(null), /without its bots/);
  assert.throws(() => parseBots({ ok: false }), /could not open/);
  const v = parseBots({
    ok: true,
    bots: [
      {
        items: [{ ask: { text: 'q', options: [1, 'a'], recommended: 'x' } }, { ask: 'bad' }],
        counts: {},
        held: [{}],
        chats: [{ item: 'x' }],
      },
      5,
    ],
    groups: [{ members: 'x', messages: [{}] }],
  });
  assert.equal(v.bots[0].name, 'Bot');
  assert.deepEqual(v.bots[0].items[0].ask, { text: 'q', options: ['a'], recommended: null });
  assert.equal(v.bots[0].items[1].ask, null);
  assert.equal(v.bots[0].needsYou, 0);
  assert.equal(v.bots[0].chats[0].item, null);
  assert.deepEqual(v.groups[0], { id: '', name: '', members: [], messages: [{ id: 0, author: null, text: '' }] });
  assert.deepEqual(parseBots({ ok: true }), { bots: [], groups: [] });
  assert.equal(parseBots({ ok: true, bots: [{ name: 'No counts' }] }).bots[0].needsYou, 0);
  assert.equal(botLine({ paused: false, needsYou: 2, items: [] } as any), '2 need you · 0 open');
});

test('the API asks the hello whether bots are offered, and a chat that did not open is an error', async () => {
  const yes = scripted((m) =>
    m === 'machine.hello' ? { capabilities: { methods: ['bots.state'] } } : m === 'bots.chat.open' ? {} : undefined,
  );
  assert.equal(await createBotsApi(yes.runtime).offered(), true);
  await assert.rejects(createBotsApi(yes.runtime).openChat('b', 'side'), /did not open/);
  await createBotsApi(yes.runtime).comment('b', 1, 'hi');
  assert.deepEqual(yes.calls.at(-1), ['bots.item.comment', { botId: 'b', number: 1, text: 'hi' }]);
  const no = scripted((m) => (m === 'machine.hello' ? { capabilities: {} } : undefined));
  assert.equal(await createBotsApi(no.runtime).offered(), false);
  const none = scripted((m) => (m === 'machine.hello' ? null : undefined));
  assert.equal(await createBotsApi(none.runtime).offered(), false);
});

test('the drawer destination appears only when offered and online, and opening a chat closes the page first', async () => {
  // the other tests' pages leave the document, so a tap finds this page's buttons
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const shown: string[] = [];
  let latest: any = null;
  function Probe({ runtime, online }: any) {
    latest = useBotsDestination(runtime, online, (id: string) => shown.push(id));
    return createElement('div', null, latest.screen);
  }
  const s = scripted((m) =>
    m === 'machine.hello' ? { capabilities: { methods: ['bots.state'] } } : m === 'bots.state' ? VIEW : undefined,
  );
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Probe, { runtime: s.runtime, online: false })));
  await flush();
  assert.equal(latest.open, undefined);
  await act(async () => root.render(createElement(Probe, { runtime: s.runtime, online: true })));
  await flush();
  assert.equal(typeof latest.open, 'function');
  (globalThis as any).__safeAreaInsets = { top: 59, bottom: 34, left: 0, right: 0 };
  await act(async () => latest.open());
  await flush();
  delete (globalThis as any).__safeAreaInsets;
  const page = JSON.parse((host.querySelector('[role="dialog"] [data-style]') as HTMLElement).dataset.style!);
  assert.deepEqual([page.paddingTop, page.paddingBottom], [59, 34], 'a full page keeps clear of the clock and the home indicator itself');
  assert.match(host.textContent!, /Molly/);
  await click('Molly');
  await click('Home Chat');
  assert.deepEqual(shown, ['c-home']);
  assert.equal(host.querySelector('[role="dialog"]'), null);
  await act(async () => latest.open());
  await flush();
  await act(async () => (host.querySelector('[role="dialog"]') as any).__requestClose());
  await flush();
  assert.equal(host.querySelector('[role="dialog"]'), null);
  await act(async () => latest.open());
  await flush();
  await click('Back');
  assert.equal(host.querySelector('[role="dialog"]'), null);
  await act(async () => root.unmount());
  host.remove();
});
