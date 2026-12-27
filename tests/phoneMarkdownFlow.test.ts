// A streaming reply draws only what changed: a block a blank line closed is not drawn again, the menu's props keep one identity, the reveal moves once a frame, and the reply keeps its views when it ends.
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

// counts the components whose function ran in each commit (React DevTools' hook sees every commit)
const ran: Record<string, number>[] = [];
(globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
  supportsFiber: true,
  renderers: new Map(),
  isDisabled: false,
  inject: () => 1,
  checkDCE() {},
  onCommitFiberUnmount() {},
  onPostCommitFiberRoot() {},
  onScheduleFiberRoot() {},
  onCommitFiberRoot(_id: number, root: any) {
    const counts: Record<string, number> = {};
    let start = commitStart;
    const walk = (f: any) => {
      for (; f; f = f.sibling) {
        if (f.actualStartTime >= start && f.actualStartTime > 0 && f.flags & 1 && [0, 11, 14, 15].includes(f.tag)) {
          const name = f.type?.displayName || f.type?.name || f.type?.type?.name || '?';
          counts[name] = (counts[name] ?? 0) + 1;
        }
        if (f.child) walk(f.child);
      }
    };
    walk(root.current);
    commitStart = performance.now();
    ran.push(counts);
  },
};
let commitStart = 0;

const { act, createElement, createRoot } = await import('./support/phone/component-kit');
const framesPath = './support/animationFrames';
const { animationFrames } = await import(framesPath);
const bubblePath = '../mobile/src/components/MessageBubble';
const { MessageBubble } = await import(bubblePath);
const menuPath = '../mobile/src/components/SelectText';
const { useMessageMenu } = await import(menuPath);

async function mount(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return {
    host,
    root,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('the message menu keeps one identity for its callbacks and its VoiceOver actions while the message grows', async () => {
  const seen: any[] = [];
  const Probe = ({ copy }: { copy: string }) => {
    seen.push(useMessageMenu(copy, () => copy));
    return null;
  };
  const v = await mount(createElement(Probe, { copy: 'a' }));
  await act(async () => v.root.render(createElement(Probe, { copy: 'a b' })));
  await act(async () => v.root.render(createElement(Probe, { copy: 'a b c' })));
  const [first, ...later] = seen;
  for (const menu of later) {
    assert.equal(menu.onBlock, first.onBlock);
    assert.equal(menu.a11y, first.a11y);
    assert.equal(menu.copyAll, first.copyAll);
    assert.equal(menu.select, first.select);
    assert.equal(menu.open, first.open);
  }
  await v.done();
});

test('a streaming reply draws the open block and not the blocks a blank line closed', async () => {
  const frames = animationFrames();
  mock.timers.enable({ apis: ['Date'], now: 5_000_000 });
  try {
    const paragraphs = Array.from({ length: 30 }, (_, i) => `Paragraph number ${i} has a few words in it.`);
    const closed = paragraphs.slice(0, 29).join('\n\n');
    const v = await mount(createElement(MessageBubble, { role: 'assistant', id: 'r', text: closed, streaming: true }));
    // 29 closed blocks are there at mount; the reply then grows by words in the last, open block
    let text = `${closed}\n\n`;
    await act(async () => v.root.render(createElement(MessageBubble, { role: 'assistant', id: 'r', text, streaming: true })));
    ran.length = 0;
    const words = paragraphs[29].split(' ');
    for (let i = 1; i <= words.length; i++) {
      text = `${closed}\n\n${words.slice(0, i).join(' ')}`;
      await act(async () => v.root.render(createElement(MessageBubble, { role: 'assistant', id: 'r', text, streaming: true })));
      for (let f = 0; f < 4; f++) {
        mock.timers.tick(17);
        await act(async () => frames.frame(0));
      }
    }
    const blockRuns = ran.map((c) => c.Block ?? 0);
    assert.ok(blockRuns.length > 10, 'the reply was redrawn as it grew');
    assert.ok(
      Math.max(...blockRuns) <= 2,
      `at most the open block and its neighbour ran in a commit, not all 30 (${Math.max(...blockRuns)})`,
    );
    await v.done();
  } finally {
    mock.timers.reset();
    frames.restore();
  }
});

test('the reveal moves once a frame, and a frame with nothing owed draws nothing', async () => {
  const frames = animationFrames();
  mock.timers.enable({ apis: ['Date'], now: 6_000_000 });
  const revealPath = '../mobile/src/useStreamReveal';
  const { useStreamRevealSteps } = await import(revealPath);
  try {
    let current: { shown: string; steps: { at: number; time: number }[] } = { shown: '', steps: [] };
    let renders = 0;
    const Probe = ({ text, streaming }: { text: string; streaming: boolean }) => {
      current = useStreamRevealSteps('flow', text, streaming);
      renders++;
      return null;
    };
    const first = 'Hello there. ';
    const v = await mount(createElement(Probe, { text: first, streaming: true }));
    assert.equal(current.shown, first, 'what was there at mount is not replayed');
    const more = `${first}${'word '.repeat(60)}`;
    await act(async () => v.root.render(createElement(Probe, { text: more, streaming: true })));
    renders = 0;
    const lengths: number[] = [];
    for (let f = 0; f < 30; f++) {
      mock.timers.tick(17);
      await act(async () => frames.frame(0));
      lengths.push(current.shown.length);
    }
    assert.ok(renders <= 31, `one render a frame at most (${renders})`);
    const gains = lengths.map((n, i) => n - (lengths[i - 1] ?? first.length));
    assert.ok(Math.max(...gains) <= 40, `no lump: the largest frame shows ${Math.max(...gains)}`);
    assert.ok(gains.filter((n) => n > 0).length >= 15, 'it moves in most frames');
    assert.ok(current.steps.length > 5, 'every frame is a step of the fade');
    // finished: the rest shows within a moment
    await act(async () => v.root.render(createElement(Probe, { text: more, streaming: false })));
    for (let f = 0; f < 60; f++) {
      mock.timers.tick(17);
      await act(async () => frames.frame(0));
    }
    assert.equal(current.shown, more);
    assert.equal(frames.pending, 0, 'and no frame is asked for once everything shows');
    await v.done();
  } finally {
    mock.timers.reset();
    frames.restore();
  }
});

test('words that change without streaming were replaced, not written: they show whole in the same frame, without a fade', async () => {
  const frames = animationFrames();
  mock.timers.enable({ apis: ['Date'], now: 7_000_000 });
  const revealPath = '../mobile/src/useStreamReveal';
  const { useStreamRevealSteps } = await import(revealPath);
  try {
    const drawn: string[] = [];
    let steps: unknown[] = [];
    const Probe = ({ text, streaming }: { text: string; streaming: boolean }) => {
      const now = useStreamRevealSteps('replaced', text, streaming);
      drawn.push(now.shown);
      ({ steps } = now);
      return null;
    };
    const draw = (text: string, streaming: boolean) => act(async () => v.root.render(createElement(Probe, { text, streaming })));
    // a saved copy the computer corrects: never cut at the length of the old words
    const saved = 'Two of three checks passed.';
    const real = `${saved} The third one is still running, and its log is open.`;
    const v = await mount(createElement(Probe, { text: saved, streaming: false }));
    drawn.length = 0;
    await draw(real, false);
    assert.deepEqual([new Set(drawn), steps, frames.pending], [new Set([real]), [], 0]);
    // the same once a reply that streamed is whole; while the rest of it still drains the flow goes on
    const written = `${real}${' word'.repeat(40)}`;
    await draw(written, true);
    await draw(written, false);
    assert.ok(drawn.at(-1)!.length < written.length, 'the end of a reply is not a lump');
    for (let f = 0; f < 60; f++) {
      mock.timers.tick(17);
      await act(async () => frames.frame(0));
    }
    drawn.length = 0;
    await draw(`${written} Corrected.`, false);
    assert.deepEqual(new Set(drawn), new Set([`${written} Corrected.`]));
    await v.done();
  } finally {
    mock.timers.reset();
    frames.restore();
  }
});
