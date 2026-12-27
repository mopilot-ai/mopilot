// A page belongs to one computer: it stays, with what is on it, while that computer is only away, is read again when it is back, and closes when it is gone for good or another one is chosen. A person who opens a chat or pulls the list meanwhile has the computer asked for at once.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { click, inputText } from './support/phone/component-kit';
import { fakeMedia } from './support/phone/m3';
import { mount, online } from './support/phone/newChatSheet';

const line = (kind: string, text: string) => ({ line: { kind, text }, chip: null, announce: null, accessibilityValue: 'Reconnecting' });
const calm = { line: null, chip: null, announce: null, accessibilityValue: 'Connected' };
/** The person is told that the phone has no way to the computer, which is waited for. */
const away = { phase: 'offline', reconnect: { pairId: 'p', attempt: 1, nextAt: null }, calm: line('reconnecting', 'Reconnecting…') };
const back = (relinks: number) => ({ phase: 'online', reconnect: null, calm, relinks });
const CAN = {
  capabilities: { methods: ['diff.list', 'scheduled.list', 'pty.open', 'pty.write'], permissionCeiling: 'auto-review', mirrors: true },
};
const chats = [
  { id: 'c1', title: 'Fix the build', state: 'idle' },
  { id: 'c2', title: 'Ship it', state: 'waiting' },
];
const stack = (host: HTMLElement) => host.querySelector('[data-stack]')!.getAttribute('data-stack');
const button = (host: HTMLElement, label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
beforeEach(() => void ((globalThis as any).__announced = []));

const app = (more: (m: string, p: any) => unknown = () => undefined, props: any = {}, snap: any = {}) =>
  mount(
    (m, p) =>
      more(m, p) ??
      (m === 'machine.hello'
        ? CAN
        : m === 'chats.recent'
          ? { chats }
          : m === 'diff.list'
            ? { files: [{ path: 'src/link.ts', status: 'modified', additions: 3, deletions: 1 }] }
            : undefined),
    props,
    { ...online, relinks: 0, calm, ...snap },
  );
const count = (s: any, method: string) => s.calls.filter(([m]: [string]) => m === method).length;

test('Changes stays open with its files while the computer is away, says so under its title, and is read again in place', async () => {
  const { host, s, change } = await app();
  await click('Open chat Fix the build');
  await click('Chat menu');
  await click('Changes');
  assert.equal(stack(host), 'home chat:c1 review:c1');
  assert.match(host.textContent!, /link\.ts/);
  const read = count(s, 'diff.list');
  await change(away);
  assert.equal(stack(host), 'home chat:c1 review:c1', 'the page a person is reading is not taken away');
  assert.match(host.textContent!, /link\.ts/);
  assert.match(host.textContent!, /Reconnecting…/);
  assert.equal(count(s, 'diff.list'), read, 'nothing is asked of a computer that is away');
  await change(back(1));
  assert.equal(stack(host), 'home chat:c1 review:c1');
  assert.doesNotMatch(host.textContent!, /Reconnecting…/);
  assert.equal(count(s, 'diff.list'), read + 1, 'what it shows is read again');
  await click('Back to chat');
  assert.equal(stack(host), 'home chat:c1');
});

test('Scheduled and the quick review stay the same way', async () => {
  const tasks = { tasks: [{ id: 't1', name: 'Nightly tests', next: null }] };
  const { host, s, change } = await app((m) => (m === 'scheduled.list' ? tasks : undefined));
  await click('Open menu');
  await click('Scheduled');
  assert.match(host.textContent!, /Nightly tests/);
  await change(away);
  assert.equal(stack(host), 'home scheduled');
  assert.match(host.textContent!, /Nightly tests/);
  assert.match(host.textContent!, /Reconnecting…/);
  const read = count(s, 'scheduled.list');
  await change(back(1));
  assert.equal(stack(host), 'home scheduled');
  assert.equal(count(s, 'scheduled.list'), read + 1);
  await click('Back');
  await click('Open chat Ship it');
  assert.equal(stack(host), 'home answer');
  await change({ ...away, relinks: 1 });
  assert.equal(stack(host), 'home answer');
  await change(back(2));
  assert.equal(stack(host), 'home answer');
});

test('choosing another computer closes the pages of the one before, in the same frame', async () => {
  const pairs = [...online.pairs, { pairId: 'p2', macId: 'm2', name: 'Laptop' }];
  const { host, change } = await app(undefined, {}, { pairs });
  await click('Open chat Fix the build');
  await click('Chat menu');
  await click('Changes');
  await change({ selectedPair: 'p2', generation: 2, phase: 'offline', reconnect: { pairId: 'p2', attempt: 0, nextAt: null } });
  assert.equal(stack(host), 'home', 'a chat of the one computer is never shown for the other');
  await change({ phase: 'online', reconnect: null, relinks: 0 });
  assert.equal(stack(host), 'home');
});

test('a computer nobody waits for any more takes its pages with it', async () => {
  const { host, change } = await app();
  await click('Open chat Fix the build');
  await click('Chat menu');
  await click('Changes');
  await change({ phase: 'error', error: 'The relay refused.', reconnect: null });
  assert.equal(stack(host), 'home');
  await change({ ...back(1), error: null });
  assert.equal(stack(host), 'home', 'they do not come back by themselves');
});

test('opening a chat and pulling the list while the computer is away ask for it at once; a failure is not an error on the page', async () => {
  const { host, s, change } = await app();
  const dialled: string[] = [];
  s.runtime.connect = async (pair: string) => {
    dialled.push(pair);
    throw new Error('Computer is offline');
  };
  await click('Open chat Fix the build');
  assert.deepEqual(dialled, [], 'a computer that is there is not asked for');
  await click('Back to chats');
  await change(away);
  assert.deepEqual(dialled, []);
  await click('Pull to refresh');
  assert.deepEqual(dialled, ['p']);
  await click('Open chat Fix the build');
  assert.deepEqual(dialled, ['p', 'p']);
  assert.doesNotMatch(host.textContent!, /Computer is offline/);
});

test('New chat keeps everything picked and typed through an outage; Start waits for the computer and says why', async () => {
  const { host, s, change } = await app(undefined, { media: fakeMedia().media });
  await click('Start a new chat');
  await inputText('Describe a task', 'hello there');
  assert.equal(button(host, 'Start chat')!.disabled, false);
  const asked = ['harnesses.list', 'projects.list', 'options.get'].map((m) => count(s, m));
  await change(away);
  assert.equal(stack(host), 'home newChat');
  assert.equal((host.querySelector('input[placeholder="Describe a task"]') as HTMLInputElement).value, 'hello there');
  assert.equal(button(host, 'Start chat')!.disabled, true);
  assert.match(host.textContent!, /Reconnecting… You can start this chat once it is back\./);
  await change(back(1));
  assert.equal(button(host, 'Start chat')!.disabled, false);
  assert.doesNotMatch(host.textContent!, /once it is back/);
  assert.deepEqual(
    ['harnesses.list', 'projects.list', 'options.get'].map((m) => count(s, m)),
    asked,
    'what it had read is not read again',
  );
});

test('what an outage kept New chat from reading is read when the computer is back', async () => {
  let up = false;
  const { host, s, change } = await app(
    (m) => {
      if (m === 'options.get' && !up) throw new Error('Connection closed');
      return undefined;
    },
    { media: fakeMedia().media },
  );
  await click('Start a new chat');
  assert.match(host.textContent!, /Couldn't reach your computer/);
  await change(away);
  assert.doesNotMatch(host.textContent!, /Couldn't reach your computer/, 'one cause is said, not two');
  up = true;
  const asked = count(s, 'options.get');
  await change(back(1));
  assert.equal(count(s, 'options.get'), asked + 1);
  assert.doesNotMatch(host.textContent!, /Couldn't reach your computer/);
  // the first read of the agents, too
  let there = false;
  const second = await app(
    (m) => {
      if (m === 'harnesses.list' && !there) throw new Error('Connection closed');
      return undefined;
    },
    { media: fakeMedia().media },
  );
  await click('Start a new chat');
  assert.ok(button(second.host, 'Retry') ?? [...second.host.querySelectorAll('button')].some((b) => b.textContent === 'Retry'));
  await second.change(away);
  assert.ok(![...second.host.querySelectorAll('button')].some((b) => b.textContent === 'Retry'), 'nothing to retry while it is away');
  there = true;
  await second.change(back(1));
  await inputText('Describe a task', 'go');
  assert.equal(button(second.host, 'Start chat')!.disabled, false);
});

test('New chat of another computer is another page: what was typed for the first is not sent to the second', async () => {
  const pairs = [...online.pairs, { pairId: 'p2', macId: 'm2', name: 'Laptop' }];
  const { host, change } = await app(undefined, { media: fakeMedia().media }, { pairs });
  await click('Start a new chat');
  await change({ selectedPair: 'p2', generation: 2, phase: 'offline', reconnect: { pairId: 'p2', attempt: 0, nextAt: null } });
  assert.equal(stack(host), 'home newChat');
  assert.equal(host.querySelector('input[placeholder="Describe a task"]'), null, 'it waits for that computer');
  await change({ phase: 'online', reconnect: null, relinks: 0 });
  assert.ok(host.querySelector('input[placeholder="Describe a task"]'));
});

test('a lost connection, and its return, is spoken once each', async () => {
  const { change } = await app();
  const heard = () => (globalThis as any).__announced as string[];
  await change({ ...away, calm: { ...away.calm, announce: { n: 1, text: 'Reconnecting…' } } });
  await change({ ...away, calm: { ...away.calm, announce: { n: 1, text: 'Reconnecting…' } } });
  await change({ ...back(1), calm: { ...calm, announce: { n: 2, text: 'Connected' } } });
  assert.deepEqual(heard(), ['Reconnecting…', 'Connected']);
  // what was said before the app drew its first page is not said again
  (globalThis as any).__announced = [];
  const other = await app(undefined, {}, { calm: { ...calm, announce: { n: 7, text: 'Connected' } } });
  await other.change({ relinks: 1 });
  assert.deepEqual(heard(), []);
});
