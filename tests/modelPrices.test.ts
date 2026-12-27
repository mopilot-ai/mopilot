// The person's own price for a model with no list price (src/lib/modelPrices.ts, ModelPrice.tsx): typed, checked, applied to all recorded history without another read, changed and removed, in Estimated cost, the Request log and Spent today.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  calls,
  responses,
  resetCtl,
  defaultState,
  useStore,
  render,
  click,
  text,
  flush,
  act,
  setValue,
} from './support/settings-harness.ts';

await setup();
const { createElement: h } = await import('react');
const { EstimatedCost } = await import('../src/components/pages/settings/EstimatedCost.tsx');
const { RequestLog } = await import('../src/components/pages/settings/RequestLog.tsx');
const { warmSpend, peekSpend, forgetSpend, SpendToday } = await import('../src/components/composer/SpendToday.tsx');
const mp = await import('../src/lib/modelPrices.ts');

const NOW = new Date(2026, 10, 22, 15, 0, 0).getTime();
const row = (o: any) => ({
  day: '2026-11-22',
  harness: 'codex',
  model: 'house-1',
  pay: 'key',
  requests: 2,
  in: 1_000_000,
  out: 0,
  cacheRead: 0,
  cacheWrite: 0,
  usd: null,
  ...o,
});
const line = (o: any) => ({ v: 1, t: '2026-11-22T10:00:00Z', harness: 'codex', outcome: 'ok', in: 1_000_000, ...o });
const reads = () => calls.filter((c) => c[0] === 'ledger.summary').length;
const prices = () => useStore.getState().prefs.modelPrices;

beforeEach(() => {
  resetCtl();
  forgetSpend();
  useStore.setState(defaultState(), true);
  responses['ledger.summary'] = { rows: [row({})], rollup: 'ok', unread: [] };
});

const q = (s: string) => document.querySelector(s) as HTMLElement;
const byText = (name: string) => [...document.querySelectorAll('button')].find((b) => text(b) === name) as HTMLButtonElement;
const field = (i: number) => document.querySelectorAll('.model-price-form input')[i] as HTMLInputElement;
const type = async (i: number, v: string) => act(async () => void setValue(field(i), v));
const submit = async () => act(async () => void (q('.model-price-form') as HTMLFormElement).requestSubmit());
const modelRow = (host: Element) => text([...host.querySelectorAll('table')][1].querySelector('tbody tr td:last-child'));

test('a price set, changed and removed reprices all history without reading the ledger again', async () => {
  const { host, unmount } = await render(h(EstimatedCost, { now: () => NOW }));
  await flush();
  assert.equal(modelRow(host), 'No list priceSet price');
  await click(byText('Set price'));
  assert.equal(byText('Save').disabled, true);
  await type(0, 'two');
  assert.equal(field(0).getAttribute('aria-invalid'), 'true');
  assert.equal(field(0).getAttribute('aria-label'), 'Input');
  assert.match(text(q('.model-price-form [role=alert]')), /Enter a number/);
  await type(1, '8');
  await submit();
  assert.equal(prices(), undefined, 'a wrong field is not saved');
  await type(0, '2');
  await type(2, '10001');
  assert.equal(byText('Save').disabled, true);
  await type(2, '0.1');
  await submit();
  assert.deepEqual(prices(), { 'house-1': { input: 2, output: 8, cacheRead: 0.1 } });
  assert.equal(modelRow(host), '$2.00your priceChange');
  assert.match(text(host.querySelector('[data-testid=estimated-cost-total]')), /About \$2\.00 for 2 priced requests/);
  await click(byText('Change'));
  assert.deepEqual([field(0).value, field(1).value, field(2).value], ['2', '8', '0.1']);
  await type(0, '3');
  await type(2, '');
  await submit();
  assert.deepEqual(prices(), { 'house-1': { input: 3, output: 8 } });
  assert.equal(modelRow(host), '$3.00your priceChange');
  await click(byText('Change'));
  await click(byText('Cancel'));
  await click(byText('Change'));
  await click(byText('Remove'));
  assert.deepEqual(prices(), {});
  assert.equal(modelRow(host), 'No list priceSet price');
  assert.equal(reads(), 1);
  await unmount();
});

test('an unpriced model below the eighth row still offers its price; a listed one and a nameless one offer none', async () => {
  const listed = Array.from({ length: 9 }, (_, i) => row({ model: `gpt-5.5-2026-01-0${i + 1}`, usd: 5 }));
  responses['ledger.summary'] = {
    rows: [...listed, row({}), row({ model: null }), row({ model: 'no good name!' })],
    rollup: 'ok',
    unread: [],
  };
  const { host, unmount } = await render(h(EstimatedCost, { now: () => NOW }));
  await flush();
  assert.equal([...host.querySelectorAll('.model-price')].length, 1);
  assert.equal(q('.model-price button').getAttribute('aria-label'), 'Set price of house-1');
  await unmount();
});

test('the request log says No list price, offers to set one, and says your price', async () => {
  responses['ledger.recent'] = [line({ req: 'house-1' }), line({ served: 'gpt-5.5' }), line({ in: undefined, req: 'house-2' }), line({})];
  const { host, unmount } = await render(h(RequestLog, { focus: null }));
  await flush();
  const cells = () => [...host.querySelectorAll('[data-testid=request-log-line]')].map((r) => text(r.querySelectorAll('td')[6]));
  assert.deepEqual(cells(), ['No list priceSet price', '$5.00', '—', 'No list price']);
  await act(async () => useStore.setState((s) => ({ prefs: { ...s.prefs, modelPrices: { 'house-1': { input: 1, output: 1 } } } })));
  assert.equal(cells()[0], '$1.00your priceChange');
  const { costText } = await import('../src/lib/requestLog.ts');
  assert.equal(costText(line({ req: 'house-1-mini' }) as any, { 'house-1': { input: 1, output: 1 } }), 'No list price');
  await unmount();
});

test('Spent today takes the same price, also one set after the reading', async () => {
  const source = { harness: 'codex', noPlan: false };
  await warmSpend(source, NOW);
  assert.equal(peekSpend(source, NOW)?.spend?.unpriced, 2);
  useStore.setState((s) => ({ prefs: { ...s.prefs, modelPrices: { 'house-1': { input: 4, output: 1 } } } }));
  const spend = peekSpend(source, NOW)!.spend!;
  assert.deepEqual([spend.usd, spend.unpriced, spend.own], [4, 0, true]);
  const { host, unmount } = await render(h(SpendToday, { read: spend }));
  assert.match(text(host), /list and your prices/);
  assert.equal(reads(), 1);
  assert.equal(peekSpend(source, NOW + 120_000), undefined);
  await unmount();
  const listed = await render(h(SpendToday, { read: { ...spend, own: false } }));
  assert.match(text(listed.host), /Estimate at list price,/);
  await listed.unmount();
});

test('a saved price is checked entry by entry, and prices only the model itself', () => {
  const own = mp.ownPrices({ 'house-1': { input: 1, output: 2 }, bad: { input: -1, output: 1 }, worse: 3 });
  assert.deepEqual(Object.keys(own), ['house-1']);
  assert.deepEqual(mp.ownPrices(undefined), {});
  assert.deepEqual(mp.ownPrices('x'), {});
  assert.equal(mp.ownKey('house-1-mini', own), null, 'a longer name is another model');
  assert.equal(mp.ownKey('house-1-20261201', own), 'house-1');
  assert.equal(mp.ownKey(null, own), null);
  assert.equal(mp.priceKeyOf('claude-x[1m]'), 'claude-x');
  assert.equal(mp.priceKeyOf('no good name!'), null);
  assert.equal(mp.hasListPrice('gpt-5.5'), true);
  assert.equal(mp.withOwnPrices([row({ usd: undefined, model: 'gpt-5.5' }) as any], {})[0].usd, 5);
  assert.deepEqual(mp.priceOfFields({ input: ' .5', output: '1.', cacheRead: '' }), { input: 0.5, output: 1 });
  assert.equal(mp.priceOfFields({ input: '1', output: '', cacheRead: '' }), null);
  assert.equal(mp.priceOfFields({ input: '1', output: '1', cacheRead: '1,5' }), null);
  assert.equal(mp.badRate(''), false);
});
