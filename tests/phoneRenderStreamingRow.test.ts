// A streaming reply as a row mounts it: paced steps on the clock, the fade riding on them, Reduce Motion showing text as it arrives, and no render for a token that shows nothing new.
import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from './support/phone/component-kit';
import { nested, streamingRig, wordAlphas } from './support/phone/streaming-kit.ts';
import { PACE } from '../src/lib/textPacer.ts';

const { useReveal } = await import(String('../mobile/src/ui/render/useReveal'));
const { ThemedStreamingMarkdown } = await import(String('../mobile/src/ui/render/connected'));
const { StreamingMarkdown } = await import(String('../mobile/src/ui/render/StreamingMarkdown'));

const rig = streamingRig();
const REPLY = 'The quick brown fox jumps over the lazy dog, and the rest of this sentence keeps arriving while it is read.';

/** Time passes: the timers and the clock the reply paces on, then the frames that draw the fade. */
async function wait(ms: number) {
  for (let t = 0; t < ms; t += 16) {
    await act(async () => mock.timers.tick(16));
    rig.now = Date.now();
    await act(async () => rig.raf.frame(rig.now));
  }
}
const start = () => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
const row = (text: string, more: Record<string, unknown> = {}) =>
  rig.mount(text, { streaming: true, ...more }, undefined, StreamingMarkdown);

afterEach(() => {
  mock.timers.reset();
  delete (globalThis as any).__phoneReduceMotion;
});

test('a reply that streams in shows in steps that only ever extend the text, with every new word fading in', async () => {
  start();
  const view = await row('');
  await view.set(REPLY);
  assert.equal(view.host.textContent, '', 'nothing shows until the first step');
  const seen: string[] = [];
  for (let i = 0; i < 40; i++) {
    await wait(32);
    const text = view.host.textContent!;
    if (text !== seen.at(-1)) seen.push(text);
  }
  assert.ok(seen.length > 4, `shown in steps: ${seen.length}`);
  for (const [i, text] of seen.entries()) {
    assert.ok(REPLY.startsWith(text), 'always a prefix of the reply');
    if (i) assert.ok(text.startsWith(seen[i - 1]!), 'each step extends the last');
  }
  assert.ok(wordAlphas(view.host).some((w) => w.alpha > 0 && w.alpha < 1) || seen.at(-1) === REPLY);
  await view.set(REPLY, { streaming: false });
  await wait(PACE.finishMs + 1500);
  assert.equal(view.host.textContent, REPLY);
  assert.equal(nested(view.host).length, 0, 'every word is opaque at the end');
  assert.equal(rig.raf.pending, 0, 'and no frame is asked for');
});

test('a reply that finished drains the rest within about finishMs, still in steps', async () => {
  start();
  const view = await row('');
  await view.set(REPLY, { streaming: false });
  const lengths = new Set<number>();
  let at = 0;
  for (; at < 2000 && view.host.textContent !== REPLY; at += 16) {
    await wait(16);
    lengths.add(view.host.textContent!.length);
  }
  assert.equal(view.host.textContent, REPLY);
  assert.ok(at <= PACE.finishMs + 200, `drained in ${at} ms`);
  assert.ok(lengths.size > 3, 'in steps, not one jump');
});

test('a row that mounts with a finished reply shows it whole, with nothing fading and nothing scheduled', async () => {
  start();
  const view = await row(REPLY, { streaming: false });
  assert.equal(view.host.textContent, REPLY);
  await wait(200);
  assert.equal(nested(view.host).length, 0);
  assert.equal(rig.raf.pending, 0);
});

test('under Reduce Motion the text shows as it arrives, with no pacing and no fade, and turning it on mid-stream shows what arrived', async () => {
  start();
  (globalThis as any).__phoneReduceMotion = true;
  const view = await row('');
  await act(async () => undefined);
  await view.set(REPLY.slice(0, 39));
  assert.equal(view.host.textContent, REPLY.slice(0, 39), 'whole, at once');
  await view.set(REPLY);
  assert.equal(view.host.textContent, REPLY);
  assert.equal(nested(view.host).length, 0);
  assert.equal(rig.raf.pending, 0);
  // the other way: paced first, then Reduce Motion turns on
  delete (globalThis as any).__phoneReduceMotion;
  const paced = await row('');
  await act(async () => undefined);
  await paced.set(REPLY);
  await wait(100);
  assert.ok(paced.host.textContent!.length < REPLY.length);
  await act(async () => (globalThis as any).__phoneReduceMotionChange(true));
  assert.equal(paced.host.textContent, REPLY);
  await wait(200);
  assert.equal(nested(paced.host).length, 0);
});

test('when the app is back in front what arrived while away shows now; a predicate that says no changes nothing', async () => {
  start();
  let back = true;
  const view = await row('', { flush: () => back });
  await view.set(REPLY);
  assert.equal(view.host.textContent, REPLY, 'unpaced');
  back = false;
  await view.set(`${REPLY} And a second sentence follows it.`);
  assert.equal(view.host.textContent, REPLY, 'paced again: nothing new shows before its first step');
  await wait(32 * 20);
  assert.ok(view.host.textContent!.length > REPLY.length);
});

test('a token that does not change what shows renders nothing more than its own props, and no state is set', async () => {
  start();
  const renders: string[] = [];
  const Probe = ({ text }: { text: string }) => {
    const shown = useReveal({ id: 'probe', text, streaming: true, reduced: false });
    renders.push(shown);
    return createElement('p', null, shown);
  };
  const view = await rig.mount('', {}, undefined, Probe);
  const root = view.root;
  const draw = (text: string) => act(async () => root.render(createElement(Probe, { text })));
  await draw('A sentence whose last wor');
  await wait(300);
  const held = renders.at(-1)!;
  assert.equal(held, 'A sentence whose last ', 'the unfinished word is held back');
  const before = renders.length;
  await draw('A sentence whose last word');
  await wait(300);
  assert.equal(renders.length, before + 1, 'one render for the new prop and none for the state: nothing new shows');
  assert.equal(renders.at(-1), held);
  await draw('A sentence whose last wordy');
  await wait(300);
  assert.equal(renders.length, before + 2);
  await wait(PACE.quietMs + 400);
  assert.equal(renders.at(-1), 'A sentence whose last wordy', 'a pause shows what was held back');
  assert.equal(renders.length, before + 3, 'one more render for that step');
});

test('two arrivals in the same instant wake the pacer once, and unmounting with a step pending stops it', async () => {
  start();
  const view = await row('');
  await act(async () => {
    await view.set(REPLY.slice(0, 50));
    await view.set(REPLY.slice(0, 80));
  });
  await wait(200);
  assert.ok(view.host.textContent!.length > 0);
  await act(async () => view.root.unmount());
  view.host.remove();
  rig.mounted.length = 0;
  assert.doesNotThrow(() => mock.timers.tick(5000));
});

test('the themed streaming row takes its colours and words from the app', async () => {
  const view = await rig.mount('A **themed** reply with `code`', { streaming: false }, undefined, ThemedStreamingMarkdown);
  assert.equal(view.host.textContent, 'A themed reply with code');
  const strong = [...view.host.querySelectorAll('span')].find((el) => el.textContent === 'themed')!;
  assert.equal(JSON.parse(strong.getAttribute('data-style')!).fontWeight, '600');
});
