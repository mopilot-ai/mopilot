// A chat's header: the title with one line under it (the agent, the computer where there is a choice, what it works on; or after a dot what is wrong), Back with its dot, and one piece of glass for the menu and, once it matters, the usage ring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';

const headerPath = '../mobile/src/components/ChatHeader';
const clientPath = '../mobile/src/remote/client';
const linkPath = '../mobile/src/macLink';
const linksPath = '../mobile/src/chatLinks';
const subsPath = '../mobile/src/presentation/subchats';
const themePath = '../mobile/src/theme';
const { ChatHeader } = await import(headerPath);
const { ownedRequest } = await import(clientPath);
const { MacLinkProvider } = await import(linkPath);
const { ChatLinkContext } = await import(linksPath);
const { SubsessionsContext } = await import(subsPath);
const { light } = await import(themePath);

const PAIRS = [
  { pairId: 'p', name: 'Studio Mac' },
  { pairId: 'q', name: 'Laptop' },
];
const online = { phase: 'online', selectedPair: 'p', pairs: PAIRS.slice(0, 1), presence: {} };
const METHODS = ['options.get', 'chats.pin', 'chats.rename', 'chats.archive', 'usage.glance'];
const CONTROLS = {
  harness: { id: 'codex', label: 'Codex' },
  methods: { pin: 'chats.pin', rename: 'chats.rename', archive: 'chats.archive' },
  options: null,
};
const style = (el: Element | null | undefined) => JSON.parse(el?.getAttribute('data-style') ?? '{}');

type Setup = {
  state?: object;
  props?: object;
  answers?: Record<string, unknown>;
  subs?: object[];
  openChat?: (id: string) => void;
  width?: number;
};
async function mount({ state = online, props = {}, answers = {}, subs = [], openChat = () => {} }: Setup = {}) {
  const calls: [string, any][] = [];
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    subscribe: () => () => {},
    onEvent: () => () => {},
    request: async (method: string, params: any) => {
      calls.push([method, params]);
      const given = method in answers ? answers[method] : method === 'machine.hello' ? { capabilities: { methods: METHODS } } : {};
      if (given instanceof Error) throw given;
      return given;
    },
  };
  const request = ownedRequest(runtime);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const draw = (more: object = {}, now: object = state) =>
    act(async () =>
      root.render(
        createElement(
          MacLinkProvider,
          { state: now },
          createElement(
            ChatLinkContext.Provider,
            { value: openChat },
            createElement(
              SubsessionsContext.Provider,
              { value: subs },
              createElement(ChatHeader, {
                request,
                chatId: 'c',
                title: 'Rate limiter for the login API',
                subtitle: 'Codex · api-server',
                back: () => {},
                controls: CONTROLS,
                reload: () => {},
                ...props,
                ...more,
              }),
            ),
          ),
        ),
      ),
    );
  await draw();
  await flush();
  return {
    host,
    draw,
    calls,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
/** The line under the title: its words, what a screen reader hears, and whether a dot stands before it. */
function line(host: HTMLElement) {
  const el = [...host.querySelectorAll('button')].find((b) =>
    /Runs on|, (Connected|Available|Asleep|Offline|Not connected)$/.test(b.getAttribute('aria-label') ?? ''),
  )!;
  const dot = [...el.querySelectorAll('[data-style]')].map(style).find((s) => s.width === 6);
  return { words: el.textContent, says: el.getAttribute('aria-label'), dot: dot?.backgroundColor ?? null, el };
}

test('the line names the agent and the folder, and the computer only where there is a choice of them', async () => {
  const one = await mount();
  assert.equal(line(one.host).words, 'Codex · api-server');
  assert.equal(line(one.host).says, 'Codex · api-server. Runs on Studio Mac, Connected');
  assert.equal(line(one.host).dot, null);
  await one.done();
  const two = await mount({ state: { ...online, pairs: PAIRS } });
  assert.equal(line(two.host).words, 'Codex · Studio Mac · api-server');
  // while a turn uses an app or a site, that is where it works
  await two.draw({ working: 'github.com' });
  assert.equal(line(two.host).words, 'Codex · Studio Mac · github.com');
  await two.done();
});

test('a sub-chat’s line names its parent, whole; a chat the list does not know yet names its agent, else the computer', async () => {
  const child = await mount({ props: { subtitle: 'Sub-chat of Fix login · part 2' } });
  assert.equal(line(child.host).words, 'Sub-chat of Fix login · part 2');
  await child.draw({ working: 'github.com' });
  assert.equal(line(child.host).words, 'Codex · github.com');
  await child.done();
  const fresh = await mount({ props: { subtitle: undefined } });
  assert.equal(line(fresh.host).words, 'Codex');
  await fresh.draw({ controls: null });
  assert.equal(line(fresh.host).words, 'Studio Mac', 'never an empty line: the title would move when the words come');
  await fresh.draw({ controls: null, last: { agent: 'Claude Code' } });
  assert.equal(line(fresh.host).words, 'Claude Code', 'what the chat last showed');
  await fresh.done();
});

test('what is wrong stands in the same line after a dot, the connection before the phone’s own copy', async () => {
  const pages: string[] = [];
  const v = await mount({ props: { saved: true, where: (page: string) => pages.push(page) } });
  assert.deepEqual([line(v.host).words, line(v.host).dot], ['Saved on this phone', light.ink2]);
  const away = { ...online, phase: 'offline', calm: { line: { kind: 'reconnecting', text: 'Reconnecting…' }, chip: null, announce: null } };
  await v.draw({}, away);
  assert.equal(line(v.host).words, 'Reconnecting…');
  await act(async () => line(v.host).el.click());
  assert.match(document.body.textContent!, /This phone lost its connection and keeps trying/, 'a tap says what is up with the computer');
  await click('Computer settings');
  assert.deepEqual(pages, ['computer:p']);
  await v.draw({ saved: false }, online);
  assert.deepEqual([line(v.host).words, line(v.host).dot], ['Codex · api-server', null]);
  await v.done();
});

test('Back says when another chat waits; the menu stands alone in a disc until the plan is 70 % used, then beside the ring', async () => {
  const glance = (usedPercent: number) => ({
    glance: {
      harness: 'codex',
      label: 'Codex',
      account: 'a',
      windows: [{ id: 'w', label: '5 h', usedPercent, resetsAt: null, at: Date.now(), stale: false }],
    },
  });
  const low = await mount({ answers: { 'usage.glance': glance(69) } });
  assert.equal(low.host.querySelector('button[aria-label*="69"]'), null);
  assert.ok(low.host.querySelector('button[aria-label="Back to chats"]'));
  await low.draw({ elsewhere: true });
  // said after the name, which stays what it leads to
  assert.equal(
    low.host.querySelector('button[aria-label="Back to chats"]')!.getAttribute('aria-valuetext'),
    'Another chat needs your input',
  );
  await low.done();
  const high = await mount({ answers: { 'usage.glance': glance(70) } });
  const ring = high.host.querySelector<HTMLElement>('button[aria-label*="70"]');
  assert.ok(ring, 'the ring is there');
  assert.equal(style(ring).width, 44);
  await high.done();
});

test('the sub-chats open from the menu, grouped by what they need', async () => {
  const opened: string[] = [];
  const row = (id: string, title: string, group?: string) => ({ id, title, state: '', waiting: false, group });
  const subs = [
    row('d', 'Write tests', 'done'),
    row('w', 'Fix types', 'working'),
    row('s', 'Port CSS', 'stopped'),
    row('n', 'Pick a name', 'needsInput'),
  ];
  const v = await mount({ subs, openChat: (id) => opened.push(id) });
  await click('Chat menu');
  await click('Sub-chats  4');
  const text = v.host.textContent!;
  const at = ['Needs input', 'Pick a name', 'Working', 'Fix types', 'Stopped', 'Port CSS', 'Done', 'Write tests'].map((word) =>
    text.indexOf(word),
  );
  assert.deepEqual(
    [...at].sort((a, b) => a - b),
    at,
    'in reading order',
  );
  assert.ok(at.every((n) => n >= 0));
  await click('Fix types');
  assert.deepEqual(opened, ['w']);
  await v.done();
  // a list that is only the last one read claims no state: the chats stand under no heading
  const old = await mount({ subs: [row('a', 'Write tests'), row('b', 'Fix types')] });
  await click('Chat menu');
  await click('Sub-chats  2');
  assert.match(old.host.textContent!, /Write tests.?Fix types/, 'one after the other, nothing between them');
  assert.doesNotMatch(old.host.textContent!, /Needs input|Working|Stopped|Done/);
  await old.done();
  const none = await mount();
  await click('Chat menu');
  assert.doesNotMatch(none.host.innerHTML, /Sub-chats/);
  await none.done();
});

test('an action that fails is said where it was asked: a pin on the page, a rename in its own sheet, which stays open', async () => {
  const said: (string | null)[] = [];
  const answers = { 'chats.pin': new Error('The pin was refused.'), 'chats.rename': new Error('The name was refused.') };
  const v = await mount({ answers, props: { failed: (message: string | null) => said.push(message) } });
  await click('Chat menu');
  await click('Pin');
  assert.deepEqual(said, [null, 'The pin was refused.']);
  assert.doesNotMatch(v.host.textContent!, /The pin was refused/, 'the header says nothing itself');
  await click('Chat menu');
  await click('Rename');
  await click('Save name');
  assert.match(v.host.textContent!, /The name was refused\./);
  assert.ok(document.querySelector('[aria-label="Chat name"]'), 'the sheet is still open');
  assert.equal(said.length, 2);
  // opened again, the sheet starts clean
  await click('Chat menu');
  await click('Rename');
  assert.doesNotMatch(v.host.textContent!, /The name was refused/);
  await v.done();
});
