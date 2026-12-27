// Read aloud on a finished reply: what is said, the marked paragraph, pause, speed and voice, and everything that stops it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';

const { createElement: h, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { ReadAloud } = await import('../src/components/thread/view/ReadAloud.tsx');
const { useStore } = await import('../src/store/core.ts');
const { holdReading, startReading, stopReading, stopReadingChat, toggleReadingPause, restartSentence, useReadAloud } = await import(
  '../src/session/readAloud.ts'
);
const { spokenPieces } = await import('../src/lib/readAloudText.ts');

const settle = async (run: () => unknown) => {
  await act(async () => {
    await run();
  });
};

type Said = { text: string; rate: number; lang: string; voice: unknown; onend: () => void; onerror: () => void };
const said: Said[] = [];
let voices: { voiceURI: string; name: string; lang: string }[] = [];
const changed = new Set<() => void>();
let cancels = 0;
Object.assign(window, {
  speechSynthesis: {
    speak: (u: Said) => said.push(u),
    cancel: () => cancels++,
    getVoices: () => voices,
    addEventListener: (_: string, f: () => void) => changed.add(f),
    removeEventListener: (_: string, f: () => void) => changed.delete(f),
  },
});
Object.assign(globalThis, {
  SpeechSynthesisUtterance: class {
    rate = 1;
    lang = '';
    voice: unknown = null;
    text: string;
    constructor(text: string) {
      this.text = text;
    }
  },
});

const REPLY = `<div data-selection-source="item"><div class="md">
<h2>Plan</h2>
<p>Run <code class="inline-code">npm test</code>. See <a href="https://x.example">the docs</a> at https://x.example/a.</p>
<p>Fixed in <button class="peer-chat-link md-chat-link">Login bug</button> today.</p>
<div class="code-block"><div class="code-header">sh<button>Copy</button></div><pre>rm -rf build</pre></div>
<ul><li><p>First point</p></li><li>Second<ul><li>Inner</li></ul></li></ul>
<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>
<span class="md-visualization">chart</span>
</div></div>`;

const reply = () => {
  const el = document.createElement('div');
  el.className = 'turn';
  el.innerHTML = REPLY;
  document.body.append(el);
  return el;
};
const marked = () => [...document.querySelectorAll('[data-reading]')].map((el) => el.tagName);
const last = () => said.at(-1)!;
const reading = () => useReadAloud.getState().reading;

test('the words are read, not the code, the addresses or the marks', () => {
  const el = reply();
  assert.deepEqual(
    spokenPieces(el).map((p) => ('pause' in p ? '(pause)' : p.text)),
    ['Plan', 'Run npm test.', 'See the docs at', 'Fixed in Login bug today.', '(pause)', 'First point', 'Second', 'Inner', 'a, b'],
  );
  el.remove();
});

test('the action appears with a voice, reads, marks, pauses, changes speed and voice and stops', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  useStore.setState({ prefs: { ...useStore.getState().prefs, readAloudRate: 1, readAloudVoice: null } });
  const el = reply();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host as any);
  await settle(() => root.render(h(ReadAloud, { threadId: 'chat', itemId: 'item' })));
  assert.equal(host.querySelector('button'), null, 'no voice, no action');
  voices = [{ voiceURI: 'v1', name: 'Ada', lang: 'en-GB' }];
  await settle(() => changed.forEach((f) => f()));
  const press = (label: string) => settle(() => (document.querySelector(`[aria-label="${label}"]`) as HTMLElement).click());
  const item = (name: string) =>
    settle(() =>
      [...document.querySelectorAll<HTMLElement>('.read-aloud-menu [role^="menuitem"]')].find((m) => m.textContent === name)!.click(),
    );
  await press('Read aloud');
  assert.equal(last().text, 'Plan');
  assert.deepEqual(marked(), ['H2']);
  await settle(() => last().onend());
  assert.equal(last().text, 'Run npm test.');
  assert.deepEqual(marked(), ['P']);
  const stale = last();
  await press('Pause reading');
  const before = said.length;
  await settle(() => stale.onend());
  assert.equal(said.length, before, 'a cancelled piece does not go on');
  await settle(() => restartSentence());
  assert.equal(said.length, before, 'paused stays paused');
  await press('Continue reading');
  assert.equal(last().text, 'Run npm test.');
  await press('Speed and voice');
  await item('1.5\u00d7');
  assert.equal(last().rate, 1.5);
  await press('Speed and voice');
  await item('Ada');
  assert.equal(last().lang, 'en-GB');
  assert.equal(last().voice, voices[0]);
  await press('Speed and voice');
  await item('System default');
  assert.equal(last().voice, null);
  await press('Speed and voice');
  await press('Speed and voice');
  await settle(() => last().onend());
  await settle(() => last().onend());
  await settle(() => last().onend());
  assert.deepEqual(marked(), ['DIV'], 'the code block is passed over in a short pause');
  const paused = said.length;
  await settle(() => t.mock.timers.tick(500));
  assert.equal(said.length, paused + 1);
  await press('Stop reading');
  assert.deepEqual(marked(), []);
  assert.equal(reading(), null);
  await settle(() => root.unmount());
  assert.equal(changed.size, 0);
  host.remove();
  el.remove();
});

test('it ends with its last word, an error, its chat, its window or another window', async () => {
  const el = reply();
  useStore.setState({ threads: { chat: { id: 'chat' } } } as never);
  const start = () => startReading('chat', 'item');
  startReading('chat', 'gone');
  assert.equal(reading(), null);
  el.querySelector('.md')!.innerHTML = '';
  start();
  assert.equal(reading(), null, 'nothing to say');
  toggleReadingPause();
  restartSentence();
  el.querySelector('.md')!.innerHTML = '<p>\u4f60\u597d</p>';
  start();
  assert.equal(last().lang, 'zh-CN');
  last().onend();
  assert.equal(reading(), null);

  start();
  last().onerror();
  assert.equal(reading(), null);
  start();
  const old = last();
  start();
  old.onerror();
  assert.ok(reading(), 'the replaced reading’s end is not this one’s');
  stopReadingChat('other');
  assert.ok(reading());
  stopReadingChat('chat');
  assert.equal(reading(), null);

  start();
  window.dispatchEvent(new window.Event('pagehide'));
  assert.equal(reading(), null);

  start();
  useStore.setState({ threads: { ...useStore.getState().threads } });
  assert.ok(reading());
  useStore.setState({ threads: {} });
  assert.equal(reading(), null);

  start();
  assert.ok(reading(), 'a chat that is not listed is read all the same');
  useStore.setState({ toasts: [] } as never);
  assert.ok(reading());
  const other = new BroadcastChannel('mopilot:read-aloud');
  other.postMessage('start');
  await new Promise((done) => setTimeout(done, 50));
  other.close();
  assert.equal(reading(), null);
  // a row scrolled away keeps being read, unmarked
  start();
  el.remove();
  toggleReadingPause();
  toggleReadingPause();
  assert.deepEqual(marked(), []);
  stopReading();
  assert.ok(cancels > 0);
});

test('the focus stays on the action through reading, and on it again when Stop or the menu goes', async () => {
  const el = reply();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host as any);
  await settle(() => root.render(h(ReadAloud, { threadId: 'chat', itemId: 'item' })));
  const button = (label: string) => host.querySelector(`[aria-label="${label}"]`) as HTMLElement;
  const first = button('Read aloud');
  first.focus();
  await settle(() => first.click());
  assert.equal(button('Pause reading'), first);
  assert.equal(document.activeElement, first);
  for (const label of ['Stop reading', 'Speed and voice']) {
    await settle(() => first.click());
    if (!reading()) await settle(() => first.click());
    button(label).focus();
    await settle(() => stopReading());
    assert.equal(document.activeElement, first, label);
  }
  await settle(() => first.click());
  button('Stop reading').focus();
  await settle(() => button('Stop reading').click());
  assert.equal(document.activeElement, first);
  // focus somewhere else is left there
  const elsewhere = document.createElement('button');
  document.body.append(elsewhere);
  await settle(() => first.click());
  elsewhere.focus();
  await settle(() => stopReading());
  assert.equal(document.activeElement, elsewhere);
  await settle(() => root.unmount());
  for (const node of [host, el, elsewhere]) node.remove();
});

test('nothing starts while a microphone is open, here or in another window', async () => {
  const el = reply();
  useStore.setState({ toasts: [] } as never);
  startReading('chat', 'item');
  const release = holdReading();
  assert.equal(reading(), null, 'the microphone stops what is read');
  const before = said.length;
  startReading('chat', 'item');
  assert.equal(said.length, before);
  assert.match(JSON.stringify(useStore.getState().toasts), /microphone is off/);
  const heard: string[] = [];
  const other = new BroadcastChannel('mopilot:read-aloud');
  other.onmessage = (e) => heard.push(e.data as string);
  const wait = () => new Promise((done) => setTimeout(done, 50));
  other.postMessage('noise');
  other.postMessage('start');
  await wait();
  assert.deepEqual(heard, ['quiet'], 'a window that begins to read is told to give way');
  other.close();
  release();
  startReading('chat', 'item');
  assert.ok(reading());
  stopReading();
  el.remove();
});
