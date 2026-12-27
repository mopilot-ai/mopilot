// A run of steps on the phone: its quiet line (what failed never cut, the time of a long step), and the sheet a tap opens with each step's command and what came of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot } from './support/phone/component-kit';

const linePath = '../mobile/src/components/ToolLine';
const rowPath = '../mobile/src/components/QuietRow';
const { ToolLine } = await import(linePath);
const { AuthoredLine } = await import(rowPath);

async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return {
    host,
    draw: (next: any) => act(async () => root.render(next)),
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
const buttons = (host: HTMLElement) => [...host.querySelectorAll('button')] as HTMLButtonElement[];
const labelled = (host: HTMLElement, label: string) => buttons(host).find((b) => b.getAttribute('aria-label') === label)!;
const tap = (el: HTMLElement) => act(async () => el.click());
const step = (key: string, text: string, more: object = {}) => ({ key, role: 'step', text, kind: 'run', ...more });
const ran = (command: string, result?: string) =>
  `Input (preview)\n${JSON.stringify(command)}${result ? `\n\nResult (preview)\n${result}` : ''}`;

test('a line says what was done and, in red and apart, what failed', async () => {
  const r = await mount(createElement(ToolLine, { steps: [step('a', 'Ran ls'), step('b', 'npm test failed', { state: 'failed' })] }));
  assert.equal(r.host.textContent!.includes('Ran 2 commands, 1 failed'), true);
  assert.ok(labelled(r.host, 'Ran 2 commands, 1 failed'));
  await r.done();
});

test('a step that runs says its time after ten seconds, and only when the phone saw it begin', async () => {
  const steps = [step('a', 'Running npm test', { state: 'running' })];
  const long = await mount(createElement(ToolLine, { steps, running: true, since: Date.now() - 24_000 }));
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
  assert.match(long.host.textContent!, /Running npm test · 2[45]s/);
  assert.equal(labelled(long.host, 'Running npm test').getAttribute('aria-busy'), 'true');
  // the step is done: no time, no work
  await long.draw(createElement(ToolLine, { steps: [step('a', 'Ran npm test')], running: true, since: null }));
  assert.doesNotMatch(long.host.textContent!, /\ds/);
  await long.done();
  const unseen = await mount(createElement(ToolLine, { steps, running: true, since: null }));
  assert.doesNotMatch(unseen.host.textContent!, /\ds/);
  await unseen.done();
});

test('the sheet lists the steps as they were typed or described; one opens on its command and its output', async () => {
  const steps = [
    step('a', 'Ran npm test', { detail: ran('npm test\n--silent', 'ok 12'), ms: 3200 }),
    step('b', 'Check the build', { detail: ran('npm run build'), state: 'failed' }),
    step('c', 'Clicked', { kind: 'other', thumbnail: 'data:image/png;base64,x', callId: 'c' }),
  ];
  const r = await mount(createElement(ToolLine, { steps }));
  assert.equal(r.host.querySelectorAll('img').length, 1, 'the last picture is in the transcript too');
  await tap(labelled(r.host, 'Ran 2 commands, 1 more step, 1 failed'));
  assert.match(r.host.textContent!, /3 steps/);
  const first = labelled(r.host, 'npm test, 3s');
  assert.equal(first.getAttribute('aria-expanded'), 'false');
  assert.doesNotMatch(r.host.textContent!, /ok 12/);
  await tap(first);
  assert.match(r.host.textContent!, /--silent/);
  assert.match(r.host.textContent!, /ok 12/);
  assert.ok(labelled(r.host, 'Check the build, failed'));
  assert.equal(labelled(r.host, 'Clicked'), undefined, 'a step with nothing more to show is no button');
  await r.done();
});

test('while a run goes on its sheet says which step still runs, how long each took and, in red, which failed; Close puts it away', async () => {
  const steps = [
    step('a', 'Running npm test', { state: 'running' }),
    step('b', 'Couldn’t read a.ts', { state: 'failed' }),
    step('c', 'Ran ls', { ms: 1200 }),
    step('d', 'Ran pwd'),
  ];
  const r = await mount(createElement(ToolLine, { steps, running: true }));
  await tap(buttons(r.host)[0]);
  const sheet = r.host.textContent!;
  assert.match(sheet, /Running npm test/);
  assert.match(sheet, /1s/);
  const ink = (words: RegExp) =>
    JSON.parse([...r.host.querySelectorAll<HTMLElement>('span[data-style]')].findLast((n) => words.test(n.textContent!))!.dataset.style!)
      .color;
  assert.notEqual(ink(/^Couldn’t read a\.ts$/), ink(/^Ran pwd$/));
  await tap(labelled(r.host, 'Close'));
  await r.done();
});

test('a lone step shows what it ran at once', async () => {
  const r = await mount(
    createElement(ToolLine, { steps: [step('a', 'Edited a.ts', { kind: 'edit', detail: 'Input (preview)\n{"path":"a.ts"}' })] }),
  );
  await tap(labelled(r.host, 'Edited a.ts'));
  assert.match(r.host.textContent!, /path: a\.ts/);
  await r.done();
});

test('a run kept from an earlier visit says that its steps come with the computer’s answer, and the open sheet then lists them', async () => {
  const r = await mount(createElement(ToolLine, { steps: [step('run:a', 'Ran 2 commands', { kind: undefined })] }));
  await tap(labelled(r.host, 'Ran 2 commands'));
  assert.match(r.host.textContent!, /The steps show once your computer answers\./);
  await r.draw(createElement(ToolLine, { steps: [step('a', 'Ran ls'), step('b', 'Ran pwd')] }));
  assert.match(r.host.textContent!, /2 commands/);
  assert.doesNotMatch(r.host.textContent!, /once your computer/);
  await r.done();
});

test('what MoPilot itself wrote is its title, with its words on a tap', async () => {
  const r = await mount(createElement(AuthoredLine, { title: 'Morning brief finished', body: 'Three things today.' }));
  assert.doesNotMatch(r.host.textContent!, /Three things/);
  await tap(labelled(r.host, 'MoPilot: Morning brief finished'));
  assert.match(r.host.textContent!, /Three things today\./);
  await tap(labelled(r.host, 'Close'));
  await r.done();
});
