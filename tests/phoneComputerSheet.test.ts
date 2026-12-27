// The sheet behind the connection line: what is up with the computer and since when, what that means for this phone's messages, a try now only where one can help, and the pages that find out more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';

const nowPath = '../mobile/src/presentation/computerNow';
const sheetPath = '../mobile/src/components/ComputerSheet';
const linkPath = '../mobile/src/macLink';
const settingsPath = '../mobile/src/screens/Settings';
const homePath = '../mobile/src/screens/Home';
const { computerNow, sinceWords } = await import(nowPath);
const { ComputerSheet } = await import(sheetPath);
const { MacLinkProvider } = await import(linkPath);
const { Settings } = await import(settingsPath);
const { Home } = await import(homePath);

const NOW = new Date(2026, 11, 24, 16, 30).getTime();
const base = {
  phase: 'offline',
  user: { id: 'u', email: 'me@example.com' },
  selectedPair: 'p',
  pairs: [{ pairId: 'p', name: 'Studio Mac' }],
  presence: {},
  outbox: [],
};
const line = (kind: string, text: string) => ({ calm: { line: { kind, text }, chip: null, announce: null } });
const chip = (kind: string, state: string, lastSeen: number | null) => ({
  calm: { line: null, chip: { kind, text: '' }, announce: null },
  presence: { p: { state, lastSeen } },
});

test('a time is said as a clock on its own day, with its weekday within a week, with its date before that', () => {
  assert.match(sinceWords(new Date(2026, 11, 24, 14, 5).getTime(), NOW), /^\d+:05/);
  assert.match(sinceWords(new Date(2026, 11, 22, 14, 5).getTime(), NOW), /Tue.*:05/);
  assert.match(sinceWords(new Date(2026, 10, 2, 14, 5).getTime(), NOW), /Nov.*2.*:05/);
});

test('each state says what it means, and a try now is offered only when this phone lost its own way', () => {
  const said = (state: object) => {
    const { state: word, body, retry, sleeps } = computerNow({ ...base, ...state }, NOW);
    return { word, body, retry, sleeps };
  };
  assert.deepEqual(said({ phase: 'online' }), { word: 'Connected', body: null, retry: false, sleeps: false });
  const lost = said(line('reconnecting', 'Reconnecting…'));
  assert.equal(lost.word, 'Reconnecting…');
  assert.match(lost.body!, /This phone lost its connection and keeps trying/);
  assert.equal(lost.retry, true);
  assert.match(said(line('stillTrying', 'Still trying to reach MoPilot…')).body!, /This phone lost its connection/);
  const none = said(line('noInternet', 'No internet connection'));
  assert.match(none.body!, /This phone is offline/);
  assert.equal(none.retry, true);
  // a computer that sleeps is not woken by asking again; the setting that keeps it awake is what helps
  const seen = new Date(2026, 11, 24, 14, 5).getTime();
  const asleep = said(chip('asleep', 'sleeping', seen));
  assert.equal(asleep.word, 'Asleep');
  assert.match(asleep.body!, /^Asleep since \d+:05.*sent then\.$/);
  assert.deepEqual([asleep.retry, asleep.sleeps], [false, true]);
  assert.match(said(chip('asleep', 'sleeping', null)).body!, /^It is asleep\./);
  const away = said(chip('macOffline', 'gone', seen));
  assert.equal(away.word, 'Offline');
  assert.match(away.body!, /^Last seen \d+:05/);
  assert.deepEqual([away.retry, away.sleeps], [false, false]);
  assert.match(said(chip('macOffline', 'gone', null)).body!, /^MoPilot may be closed there/);
  // connected but silent, and catching up
  const silent = said({ phase: 'online', ...line('macNotAnswering', "Your computer isn't answering") });
  assert.match(silent.body!, /connected but does not answer/);
  assert.equal(silent.retry, false);
  assert.deepEqual(said({ phase: 'online', ...line('updating', 'Updating…') }), {
    word: 'Updating…',
    body: null,
    retry: false,
    sleeps: false,
  });
  // the relay turned the phone away: its words, and no button, as it asks again by itself
  const refused = said({ refusal: 'capacity', ...line('reconnecting', 'Reconnecting…') });
  assert.match(refused.body!, /at capacity/);
  assert.equal(refused.retry, false);
});

async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const draw = (next: any) => act(async () => root.render(next));
  await draw(node);
  await flush();
  return { host, draw, done: async () => (await act(async () => root.unmount()), host.remove()) };
}

test('the sheet tries once per tap, says that it tries, and opens the pages that find out more', async () => {
  const went: string[] = [];
  const connects: string[] = [];
  let answer: () => void = () => undefined;
  const runtime: any = {
    snapshot: () => base,
    subscribe: () => () => undefined,
    onEvent: () => () => undefined,
    connect: (pair: string) => (
      connects.push(pair), new Promise<void>((_, reject) => (answer = () => reject(new Error('Computer is offline'))))
    ),
    request: async () => ({}),
  };
  const at = (state: object, open = true) =>
    createElement(
      MacLinkProvider,
      { state: { ...base, ...state }, runtime },
      createElement(ComputerSheet, { open, onClose: () => went.push('closed'), page: (page: string) => went.push(page) }),
    );
  const v = await mount(at(line('reconnecting', 'Reconnecting…')));
  assert.match(v.host.textContent!, /Studio Mac/);
  await click('Try again now');
  assert.deepEqual(connects, ['p']);
  assert.match(v.host.textContent!, /Trying…/);
  await click('Trying…').catch(() => undefined);
  assert.deepEqual(connects, ['p'], 'one try at a time');
  await act(async () => answer());
  await flush();
  assert.match(v.host.textContent!, /Try again now/, 'a failed try adds nothing: the line still says how it is');
  await click('Troubleshoot');
  await click('Connection log');
  await click('Computer settings');
  assert.deepEqual(went, ['closed', 'troubleshoot:p', 'closed', 'log:p', 'closed', 'computer:p']);
  // asleep: no try, but the setting that prevents it
  await v.draw(at(chip('asleep', 'sleeping', null)));
  assert.doesNotMatch(v.host.textContent!, /Try again now/);
  assert.match(v.host.textContent!, /Keep this computer awake/);
  // a try still under way when the page goes is let go quietly
  await v.draw(at(line('stillTrying', 'Still trying to reach MoPilot…')));
  await click('Try again now');
  await v.done();
  await act(async () => answer());
});

test('outside the app there is nothing to say, and nothing is drawn', async () => {
  const v = await mount(createElement(ComputerSheet, { open: true, onClose: () => undefined, page: () => undefined }));
  assert.equal(v.host.textContent, '');
  await v.done();
});

test('the line under Chats opens the sheet; without a way to Settings it is only a line', async () => {
  const pages: string[] = [];
  const state = { ...base, ...line('noInternet', 'No internet connection') };
  const home = (extra: object) =>
    createElement(MacLinkProvider, { state }, createElement(Home, { line: 'No internet connection', children: null, ...extra }));
  const v = await mount(home({ page: (page: string) => pages.push(page) }));
  await click('No internet connection, Details');
  assert.match(v.host.textContent!, /This phone is offline\./);
  await click('Connection log');
  assert.deepEqual(pages, ['log:p']);
  await v.done();
  const plain = await mount(home({}));
  assert.doesNotMatch(plain.host.textContent!, /Details/);
  await plain.done();
});

test('a page opened from the sheet goes back to where the person was; one reached from the computer’s page goes back there', async () => {
  let left = 0;
  const runtime: any = {
    snapshot: () => base,
    subscribe: () => () => undefined,
    onEvent: () => () => undefined,
    request: async () => ({}),
    features: async () => null,
  };
  const settings = (start?: string) =>
    createElement(Settings, {
      runtime,
      state: base,
      pushUi: { step: 'granted', prefs: { enabled: true }, busy: false },
      busy: false,
      error: null,
      home: () => left++,
      pair: () => undefined,
      connect: () => undefined,
      remove: () => undefined,
      signOut: () => undefined,
      deleteAccount: async () => undefined,
      start,
    });
  const back = (host: HTMLElement) =>
    act(async () => (host.querySelector('button[aria-label="Back"], button[aria-label="Close"]') as HTMLElement).click());
  const log = await mount(settings('log:p'));
  assert.match(log.host.textContent!, /Connection log/);
  await back(log.host);
  assert.equal(left, 1);
  await log.done();
  // the checks, then their log: back to the checks, then out
  const checks = await mount(settings('troubleshoot:p'));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 1700)));
  await click('Connection log');
  await back(checks.host);
  assert.equal(left, 1, 'the log goes back to the checks');
  assert.match(checks.host.textContent!, /Troubleshoot/);
  await back(checks.host);
  assert.equal(left, 2);
  await checks.done();
});
