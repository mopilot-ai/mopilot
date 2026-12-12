// The usage ring's reading on the phone (mobile/src/remote/usageGlance.ts, ui/settings/usageSheet.ts): the figure is the most used window still in its period, nothing is ever made up, and the reader keeps its pace.
import './support/phone/register.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';
const glancePath = '../mobile/src/remote/usageGlance.ts';
const { parseGlance, loadGlance, ringFigure, ringLevel, glanceReader, GLANCE_EVERY_MS } = await import(glancePath);
const sheetPath = '../mobile/src/ui/settings/usageSheet.ts';
const { sheetWindow, resetClock } = await import(sheetPath);
const { ownedRequest } = await import('../mobile/src/remote/client.ts' as string);

const NOW = new Date(2026, 11, 4, 12, 0, 0).getTime();
const sec = (ms: number) => Math.round(ms / 1000);
const win = (over: object = {}) => ({ label: '5h', usedPercent: 38, resetsAt: sec(NOW + 3 * 3600_000), at: NOW, stale: false, ...over });
const glance = (windows: object[]) => ({ harness: 'claude', label: 'Claude Code', account: 'a', computer: null, windows });

test('the ring shows the most used window still in its period, amber from 75 and red from 90', () => {
  assert.deepEqual(ringFigure(glance([win(), win({ label: 'Weekly', usedPercent: 93.2 })]), NOW), {
    used: 93,
    level: 'full',
    stale: false,
  });
  assert.deepEqual([74, 75, 89, 90, 100].map(ringLevel), ['plain', 'warn', 'warn', 'full', 'full']);
  assert.equal(ringFigure(glance([win({ usedPercent: 100, resetsAt: null })]), NOW).used, 100);
  // a window past its reset says nothing, however full it was
  assert.equal(ringFigure(glance([win({ usedPercent: 99, resetsAt: sec(NOW - 1000) }), win()]), NOW).used, 38);
  assert.equal(ringFigure(glance([win({ resetsAt: sec(NOW - 1000) })]), NOW), null);
  assert.equal(ringFigure(glance([]), NOW), null);
  assert.equal(ringFigure(null, NOW), null);
  for (const old of [win({ stale: true }), win({ at: 0 }), win({ at: NOW - 24 * 3600_000 })])
    assert.equal(ringFigure(glance([old]), NOW).stale, true);
});

test('a reply is read strictly: no glance is nothing, a malformed one is refused', () => {
  assert.equal(parseGlance({ glance: null }), null);
  const read = parseGlance({ glance: { ...glance([win({ resetsText: 'tomorrow' })]), computer: 'box' } });
  assert.deepEqual([read.computer, read.windows[0].resetsText], ['box', 'tomorrow']);
  for (const bad of [null, {}, { glance: 3 }, { glance: { harness: 'x' } }, { glance: { ...glance([{}]) } }])
    assert.throws(() => parseGlance(bad), JSON.stringify(bad));
});

const snap: any = { selectedPair: 'p', generation: 1, phase: 'online' };
function mac(methods: string[], answer: () => unknown) {
  const s = scripted((m) => (m === 'machine.hello' ? { capabilities: { methods } } : m === 'usage.glance' ? answer() : undefined), snap);
  return { s, request: ownedRequest(s.runtime, snap), asked: () => s.calls.filter(([m]) => m === 'usage.glance') };
}

test('a computer without usage.glance is never asked, has no ring and is not polled', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let hellos = 0;
  const quiet = mac(['usage.get'], () => assert.fail('asked'));
  const seen: unknown[] = [];
  const stop = glanceReader(
    (m: string, p: any) => (m === 'machine.hello' && hellos++, quiet.request(m, p)),
    {},
    (g: unknown) => seen.push(g),
  );
  for (let i = 0; i < 6; i++) await flush();
  t.mock.timers.tick(5 * GLANCE_EVERY_MS);
  for (let i = 0; i < 6; i++) await flush();
  assert.deepEqual([seen, hellos], [[null], 1]);
  stop();
  const old = mac(['usage.get'], () => assert.fail('asked'));
  assert.equal(await loadGlance(old.request, {}), undefined);
  assert.equal(old.asked().length, 0);
});

test('a failed capability check starts no usage poll for that connection', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const seen: unknown[] = [];
  let calls = 0;
  const stop = glanceReader(
    async () => {
      calls++;
      throw new Error('connection went away before hello');
    },
    {},
    (g) => seen.push(g),
  );
  await flush();
  t.mock.timers.tick(5 * GLANCE_EVERY_MS);
  await flush();
  assert.deepEqual([calls, seen], [1, [null]]);
  stop();
});

test('the reader reads at once and a minute after each answer, never twice at once, and stops', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW });
  let used = 10;
  let release: (() => void) | null = null;
  let broken = false;
  const m = mac(['usage.glance'], () => {
    if (broken) throw new Error('away');
    const reply = { glance: glance([win({ usedPercent: used })]) };
    return used === 20 ? new Promise((resolve) => (release = () => resolve(reply))) : reply;
  });
  const seen: any[] = [];
  const stop = glanceReader(m.request, { chatId: 'c1' }, (g: any) => seen.push(g?.windows[0].usedPercent ?? null));
  const settle = async () => {
    for (let i = 0; i < 6; i++) await flush();
  };
  await settle();
  assert.deepEqual([seen, m.asked()[0][1]], [[10], { chatId: 'c1' }]);
  used = 20;
  t.mock.timers.tick(GLANCE_EVERY_MS);
  await settle();
  // a read that hangs is not joined by another
  t.mock.timers.tick(5 * GLANCE_EVERY_MS);
  await settle();
  assert.equal(m.asked().length, 2);
  used = 30;
  (release as unknown as () => void)();
  await settle();
  assert.deepEqual(seen, [10, 20]);
  // a read that fails shows nothing rather than a figure that may be another login's
  broken = true;
  t.mock.timers.tick(GLANCE_EVERY_MS);
  await settle();
  assert.equal(seen.at(-1), null);
  stop();
  t.mock.timers.tick(5 * GLANCE_EVERY_MS);
  await settle();
  assert.equal(m.asked().length, 3);
});

test('a reader disposed during its read publishes nothing', async () => {
  let release: () => void = () => {};
  const m = mac(['usage.glance'], () => new Promise((resolve) => (release = () => resolve({ glance: null }))));
  const seen: unknown[] = [];
  const stop = glanceReader(m.request, {}, (g: unknown) => seen.push(g));
  for (let i = 0; i < 4; i++) await flush();
  stop();
  release();
  for (let i = 0; i < 4; i++) await flush();
  assert.deepEqual(seen, []);
});

test('the sheet lists each window as used and reset, with the share left beside it', () => {
  assert.match(sheetWindow(win({ usedPercent: 93 }), NOW).value, /^93% used · resets \d{1,2}:00/);
  assert.equal(sheetWindow(win({ usedPercent: 93 }), NOW).left, '7% left');
  assert.match(resetClock(win({ resetsAt: sec(NOW + 3 * 86_400_000) }), NOW), /resets \S+,? \d{1,2}:00/);
  assert.equal(resetClock(win({ resetsAt: null, resetsText: 'tomorrow' }), NOW), 'resets tomorrow');
  assert.equal(resetClock(win({ resetsAt: null }), NOW), null);
  assert.equal(resetClock(win({ resetsAt: sec(NOW - 1) }), NOW), null);
  assert.equal(sheetWindow(win({ resetsAt: null }), NOW).value, '38% used');
  assert.match(sheetWindow(win({ stale: true }), NOW).value, /· Last known$/);
  const past = sheetWindow(win({ resetsAt: sec(NOW - 1000) }), NOW);
  assert.deepEqual([past.used, past.value, past.left], [null, 'Refresh needed', null]);
});
