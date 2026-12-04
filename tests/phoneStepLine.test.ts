// A step of the agent as a button (parity slice 2, #4571): VoiceOver hears whether it is open and busy; opened it shows its whole words, what it ran and its picture, in the timeline and when it stands alone.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const base = '../mobile/src/ui/transcript';
const { StepLine } = await import(`${base}/StepLine`);
const { ActivityGroup } = await import(`${base}/ActivityGroup`);
const { showLocale } = await import(`${base}/../i18n`);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  await showLocale('en');
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function render(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return host;
}
const step = (over: any = {}) => ({
  kind: 'tool-call',
  id: 's',
  text: 'Ran npm test',
  tool: 'run',
  state: 'done',
  durationMs: 1500,
  ...over,
});
const button = (host: HTMLElement) => host.querySelector('button') as HTMLElement;

test('a step is a button that says it is closed, opens to show what it ran, and closes again', async () => {
  const host = await render(createElement(StepLine, { step: step({ detail: 'npm test\n12 passed' }) }));
  assert.equal(button(host).getAttribute('aria-expanded'), 'false');
  assert.equal(button(host).getAttribute('aria-label'), 'Ran npm test');
  assert.equal(button(host).getAttribute('aria-description'), 'Show what it did');
  assert.equal(host.textContent!.includes('12 passed'), false, 'closed, only the line shows');
  await act(async () => button(host).click());
  assert.equal(button(host).getAttribute('aria-expanded'), 'true');
  assert.ok(host.textContent!.includes('12 passed'), 'opened, what it ran is under it');
  await act(async () => button(host).click());
  assert.equal(button(host).getAttribute('aria-expanded'), 'false');
  assert.equal(host.textContent!.includes('12 passed'), false);
});

test('a step with nothing more to show still opens, and a running one is busy, a failed one named so', async () => {
  const lone = await render(createElement(StepLine, { step: step({ state: 'running' }) }));
  assert.equal(button(lone).getAttribute('aria-busy'), 'true');
  await act(async () => button(lone).click());
  assert.equal(button(lone).getAttribute('aria-expanded'), 'true');
  const failed = await render(createElement(StepLine, { step: step({ state: 'failed' }) }));
  assert.match(button(failed).getAttribute('aria-label')!, /fail/i);
});

test('a screenshot the step took shows under it', async () => {
  const host = await render(createElement(StepLine, { step: step({ thumbnail: 'data:image/png;base64,AAAA', callId: 'c1' }) }));
  assert.equal(host.querySelector('img')!.getAttribute('src'), 'data:image/png;base64,AAAA', 'the picture shows with the step');
});

test('the same step opens inside the timeline of a group', async () => {
  const item = {
    kind: 'tool-run',
    id: 'r',
    summary: 'Took 2 steps',
    running: false,
    steps: [step({ id: 'a', detail: 'out A' }), step({ id: 'b', text: 'Ran ls', detail: 'out B' })],
  };
  const host = await render(createElement(ActivityGroup, { item }));
  await act(async () => button(host).click());
  const steps = () => [...host.querySelectorAll('button')].slice(1) as HTMLElement[];
  assert.equal(steps().length, 2);
  await act(async () => steps()[1].click());
  assert.ok(host.textContent!.includes('out B'));
  assert.equal(host.textContent!.includes('out A'), false, 'one step opens without the other');
});

test('the hint is said in Chinese on a Chinese phone', async () => {
  await showLocale('zh-Hans');
  const host = await render(createElement(StepLine, { step: step() }));
  assert.equal(button(host).getAttribute('aria-label'), 'Ran npm test');
  assert.ok(button(host).getAttribute('aria-description') === '展开看它做了什么');
  await act(async () => button(host).click());
  assert.ok(button(host).getAttribute('aria-description') === '收起');
});

test('an opened step still folds on a tap on its selectable words: iOS gives a native button no touch over selectable text', async () => {
  const host = await render(createElement(StepLine, { step: step({ detail: 'npm test\n12 passed' }) }));
  await act(async () => button(host).click());
  const opener = button(host) as any;
  // the phone's native button (the one that animates its press) loses the touch to the text; React Native's own pressable does not
  assert.equal(opener.getAttribute('data-press-ms'), null, 'not the native button');
  assert.equal(typeof opener.__press.onLongPress, 'function', 'a hold selects and does not also fold');
  opener.__press.onLongPress();
  assert.equal(button(host).getAttribute('aria-expanded'), 'true');
  await act(async () => button(host).click());
  assert.equal(button(host).getAttribute('aria-expanded'), 'false');
});
