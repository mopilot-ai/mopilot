// The extension's pages when nobody answers their question: Chrome opens a page before the extension's background runs (just turned on, just updated), so the page asks again instead of staying blank.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { background, fakeTimers, mock, page, startOptions, tick } from './support/extension-background/fixture.ts';
import { el, panelPage } from './support/side-panel-page.ts';
import { fakeChromeApi } from './support/chrome-extension-kit.ts';

const { VIEWS, FOLLOW_MS }: any = await import('../electron/chrome-extension/src/options.mjs');
const { startSidePanel, STATES }: any = await import('../electron/chrome-extension/src/sidePanel.mjs');
const { OptionsTabs, SETTINGS_MS }: any = await import('../electron/chrome-extension/src/optionsTabs.mjs');
const { ANSWER_MS, ASK_AGAIN_MS, UNANSWERED_MAX, StatusFollow, restartExtension }: any = await import(
  '../electron/chrome-extension/src/statusFollow.mjs'
);

/** Chrome's words to a page whose extension has no background yet. */
const nobody = () => {
  throw new Error('Could not establish connection. Receiving end does not exist.');
};
/** Chrome keeping a question for good: an extension whose background it failed to register gets neither answer nor error. */
const silence = () => new Promise(() => undefined);
/** Runs the page's one timer, which must be a quick one: a question's time limit, or when it asks again. */
async function askAgain(timers: any, what: string) {
  const [next, ...more] = timers.timeouts.splice(0);
  assert.equal(next?.ms, FOLLOW_MS.connecting, what);
  assert.equal(more.length, 0, what);
  await next.f();
  await tick();
}

test('the connection page asks again until its background answers, then shows the connection', async () => {
  const p = page('#welcome');
  // pinned already: nothing but the connection is left for the page to follow
  (p.chrome as any).action.getUserSettings = async () => ({ isOnToolbar: true });
  const answers = [nobody, () => undefined, () => ({}), () => ({ status: 'connected', port: 47615 })];
  p.chrome.reply = () => answers.shift()!();
  await startOptions(p.g).ready;
  await tick();
  for (const what of ['nobody was there', 'an answer with nothing in it', 'an answer with no status']) {
    assert.equal(p.els.line.textContent, VIEWS.connecting.text, what);
    await askAgain(p.timers, what);
  }
  assert.equal(p.els.line.textContent, VIEWS.connected.text);
  assert.equal(p.timers.timeouts.length, 0, 'the connection is up and the extension pinned: nothing left to follow');
});

test('a press on the connection page that meets nobody leaves the page following the connection', async () => {
  const p = page('#pair=host');
  p.chrome.reply = nobody;
  // MoPilot opened the page to connect: the page's own first request is lost the same way
  await startOptions(p.g).ready;
  p.chrome.reply = () => ({ status: 'unpaired', port: null });
  await askAgain(p.timers, 'the request to connect met nobody');
  assert.equal(p.els.line.textContent, VIEWS.unpaired.text);
  assert.equal(p.els.connect.hidden, false, 'Connect is there to press');
  p.chrome.reply = nobody;
  await p.els.connect.listeners.click();
  p.chrome.reply = () => ({ status: 'connected', port: 47615 });
  await askAgain(p.timers, 'the press met nobody');
  assert.equal(p.els.line.textContent, VIEWS.connected.text);
});

test('the side panel asks again until its background answers, then shows the chat', async () => {
  let up = false;
  const p = panelPage({ reply: (m: any) => (up ? { status: 'connected', ...(m.type === 'panel' ? { result: {} } : {}) } : nobody()) });
  await startSidePanel(p.g).ready;
  await tick();
  assert.equal(p.els['state-title'].textContent, STATES.connecting.title);
  assert.equal(p.els.composer.hidden, true);
  up = true;
  await askAgain(p.timers, 'nobody was there');
  assert.equal(p.els.state.hidden, true);
  assert.equal(p.els.composer.hidden, false);
});

test('the settings tabs read a question nobody answered as not connected, never as Chrome’s own words', async () => {
  const chrome: any = fakeChromeApi();
  chrome.reply = nobody;
  const els: Record<string, any> = {};
  const document: any = {
    getElementById: (id: string) => (els[id] ??= el()),
    createElement: (tag: string) => el(tag),
    activeElement: null,
  };
  const timers = fakeTimers();
  const tabs = new OptionsTabs({ document, chrome, ...timers });
  // Connection: the line above says what the connection does; the name waits for it
  await tabs.select('connection');
  assert.equal(els['settings-error'].hidden, true);
  assert.equal(els['name-form'].hidden, true);
  await tabs.select('sites');
  assert.equal(els['settings-error'].textContent, 'Connect to MoPilot to see these settings.');
  chrome.reply = () => ({ status: 'connected', result: { name: 'Work', sites: [] } });
  await tabs.select('connection');
  assert.equal(els['name-form'].hidden, false);
  assert.equal(els['chrome-name'].value, 'Work');
  // a new name nobody took: it stays in its field, and the page says it wasn't saved
  chrome.reply = nobody;
  els['chrome-name'].value = 'Home';
  await tabs.rename();
  assert.equal(els['settings-error'].hidden, false);
  assert.equal(els['settings-error'].textContent, "Couldn't save that. Try again.");
  assert.equal(els['name-form'].hidden, false);
  assert.equal(els['chrome-name'].value, 'Home');
  // a change Chrome never answers ends the same way, and its buttons come back
  chrome.reply = silence;
  const renamed = tabs.rename();
  assert.equal(els['save-name'].disabled, true);
  assert.deepEqual(
    timers.timeouts.map((t: any) => t.ms),
    [SETTINGS_MS],
  );
  timers.timeouts.splice(0)[0].f();
  await renamed;
  assert.equal(els['settings-error'].textContent, "Couldn't save that. Try again.");
  assert.equal(els['save-name'].disabled, false);
  assert.equal(timers.timeouts.length, 0);
  // a read still under way when the user goes on to Shortcuts doesn't clear what that tab has to say
  let read: (r: any) => void = () => undefined;
  chrome.reply = () => new Promise((resolve) => (read = resolve));
  chrome.commands.getAll = async () => {
    throw new Error('Chrome kept its shortcuts to itself.');
  };
  const reading = tabs.select('connection');
  await tabs.select('shortcuts');
  read({ status: 'connected', result: { name: 'Work', sites: [] } });
  await reading;
  assert.equal(els['settings-error'].textContent, 'Chrome kept its shortcuts to itself.');
  chrome.commands.getAll = async () => [];
  chrome.reply = silence;
  // but a change does tell how it ended
  const left = tabs.rename();
  await tabs.select('shortcuts');
  assert.equal(els['settings-error'].hidden, true);
  timers.timeouts.splice(0)[0].f();
  await left;
  assert.equal(els['settings-error'].hidden, false);
  assert.equal(els['settings-error'].textContent, "Couldn't save that. Try again.");
});

/** Lets `n` questions go without an answer, each asked a second after the last one's time was up. */
async function unanswered(timers: any, n: number) {
  for (let i = 1; i <= n; i++) {
    await askAgain(timers, `question ${i} had its time`);
    if (i < n) await askAgain(timers, `question ${i} asked again`);
  }
}

test('a question Chrome never answers leaves the connection page neither blank nor stuck', async () => {
  assert.equal(ANSWER_MS, FOLLOW_MS.connecting);
  assert.equal(ASK_AGAIN_MS, FOLLOW_MS.connecting);
  const p = page();
  p.chrome.reply = silence;
  const started = startOptions(p.g);
  await unanswered(p.timers, 1);
  await started.ready;
  assert.equal(p.els.line.textContent, VIEWS.connecting.text);
  p.chrome.reply = () => ({ status: 'unpaired', port: null });
  await askAgain(p.timers, 'asked again');
  assert.equal(p.els.line.textContent, VIEWS.unpaired.text);
  // an answer missing later leaves the state and its button where they are, and the page asking
  p.chrome.reply = silence;
  const asked = started.refresh();
  p.timers.timeouts.shift();
  await unanswered(p.timers, 1);
  await asked;
  assert.equal(p.els.line.textContent, VIEWS.unpaired.text);
  assert.equal(p.els.connect.hidden, false);
  p.chrome.reply = () => ({ status: 'connected', port: 47615 });
  await askAgain(p.timers, 'asked again after a missing answer');
  assert.equal(p.els.line.textContent, VIEWS.connected.text);
  // connected, the page asks nothing by itself; a press nobody answers makes it ask how things are
  assert.equal(p.timers.timeouts.length, 0);
  p.chrome.reply = silence;
  void p.els.disconnect.listeners.click();
  p.chrome.reply = () => ({ status: 'offline', port: 47615 });
  await askAgain(p.timers, 'the press had no answer');
  assert.equal(p.els.line.textContent, VIEWS.offline.text);
});

test('a background that never started: the connection page says so and starts the extension again', async () => {
  for (const [hash, reopened] of [
    ['#welcome', '#welcome'],
    ['#pair=host', ''],
  ]) {
    const p = page(hash);
    let late: (r: any) => void = () => undefined;
    p.chrome.reply = () => new Promise((resolve) => (late = resolve));
    startOptions(p.g);
    // MoPilot's own request to connect waits longer than a question for the status, which the page asks beside it
    if (hash === '#pair=host') await askAgain(p.timers, 'the request to connect had no answer');
    await unanswered(p.timers, UNANSWERED_MAX - 1);
    assert.equal(p.els.line.textContent, VIEWS.connecting.text, hash);
    assert.equal(p.els.restart.hidden, true, hash);
    await askAgain(p.timers, 'asked again');
    await unanswered(p.timers, 1);
    assert.equal(p.els.line.textContent, "The extension didn't start.", hash);
    assert.equal(p.els.dot.className, 'dot error', hash);
    assert.equal(p.els.restart.hidden, false, hash);
    p.els.restart.listeners.click();
    await tick();
    assert.equal((p.chrome as any).store.local.reopenPage.hash, reopened);
    assert.deepEqual((p.chrome as any).log.at(-1), ['runtime.reload']);
    // it goes on asking, and a background that was only very late shows as it is
    assert.equal(p.timers.timeouts.length, 1);
    late({ status: 'unpaired', port: null });
    await tick();
    assert.equal(p.els.line.textContent, VIEWS.unpaired.text, hash);
    assert.equal(p.els.restart.hidden, true, hash);
  }
});

test('an extension started again opens its page again, once; without the note it still starts', async () => {
  const opened = (chrome: any) => chrome.log.filter((l: any) => l[0] === 'tabs.create').map((l: any) => l[1].url);
  const unopened = (c: any) => /open its page again/.test(String(c.arguments[0]));
  for (const [hash, age] of [
    ['#welcome', 1_000],
    ['', 1_000],
    // left by a restart that failed too: it opens nothing whenever the extension starts at last
    ['', 61_000],
  ] as const) {
    const { chrome, warn } = await background({ before: (c) => (c.store.local.reopenPage = { hash, at: Date.now() - age }) });
    await tick();
    assert.deepEqual(opened(chrome), age > 60_000 ? [] : [`chrome-extension://${chrome.runtime.id}/options.html${hash}`]);
    assert.equal('reopenPage' in chrome.store.local, false);
    warn.mock.restore();
  }
  const usual = await background();
  await tick();
  assert.deepEqual(opened(usual.chrome), [], 'an ordinary start opens nothing');
  assert.ok(!usual.warn.mock.calls.some(unopened));
  usual.warn.mock.restore();
  const broken = await background({
    before: (c) => {
      c.storage.local.get = async (key: string) => {
        if (key === 'reopenPage') throw new Error('storage is away');
        return { [key]: c.store.local[key] };
      };
    },
  });
  await tick();
  assert.ok(broken.warn.mock.calls.some(unopened));
  broken.warn.mock.restore();
  // a page whose note can't be kept starts the extension all the same
  const chrome: any = fakeChromeApi();
  chrome.storage.local.set = async () => {
    throw new Error('storage is full');
  };
  const warn = mock.method(console, 'warn', () => undefined);
  await restartExtension(chrome);
  warn.mock.restore();
  assert.deepEqual(chrome.log.at(-1), ['runtime.reload']);
});

test('an error a press comes to stays, with its button, whatever becomes of the questions; it goes once the connection changes', async () => {
  for (const end of ['answered', 'missing']) {
    const p = page();
    p.chrome.reply = () => ({ status: 'offline', port: 47615 });
    const started = startOptions(p.g);
    await started.ready;
    p.timers.timeouts.splice(0);
    // one had no answer already
    p.chrome.reply = silence;
    void started.refresh();
    await askAgain(p.timers, 'no answer in time');
    // the press's answer and the next question's are held back
    let answer: (r: any) => void = () => undefined;
    let refused: (r: any) => void = () => undefined;
    p.chrome.reply = (m: any) => new Promise((resolve) => (m.type === 'status' ? (answer = resolve) : (refused = resolve)));
    const pressed = p.els.launch.listeners.click();
    await askAgain(p.timers, 'a second after the press');
    refused({ status: 'offline', error: 'Open MoPilot from Applications.' });
    await pressed;
    if (end === 'answered') answer({ status: 'offline', port: 47615 });
    else p.timers.timeouts.shift()!.f();
    await tick();
    assert.equal(p.els.line.textContent, 'Open MoPilot from Applications.', end);
    assert.equal(p.els.launch.hidden, false, `${end}: Open MoPilot is there to press again`);
    // the retries say nothing new; MoPilot, opened as it says, does, and then gone again it is only not open
    for (const [status, line] of [
      ['connecting', 'Open MoPilot from Applications.'],
      ['offline', 'Open MoPilot from Applications.'],
      ['connected', VIEWS.connected.text],
      ['offline', VIEWS.offline.text],
    ]) {
      p.chrome.reply = () => ({ status, port: 47615 });
      // connected, nothing follows by itself
      if (!p.timers.timeouts.length) void started.refresh();
      for (const t of p.timers.timeouts.splice(0)) t.f();
      await tick();
      assert.equal(p.els.line.textContent, line, `${end}: ${status}`);
    }
  }
});

test('an error a press came to gives way to MoPilot starting, or asking the user, while the status is the same word', async () => {
  for (const news of ['starting', 'asking'] as const) {
    const p = page();
    p.chrome.reply = (m: any) => (m.type === 'status' ? { status: 'unpaired' } : { status: 'unpaired', error: "MoPilot isn't open." });
    const started = startOptions(p.g);
    await started.ready;
    await p.els.connect.listeners.click();
    await started.refresh();
    assert.equal(p.els.line.textContent, "MoPilot isn't open.");
    p.chrome.reply = () => ({ status: 'unpaired', [news]: true });
    await started.refresh();
    assert.equal(p.els.line.textContent, VIEWS[news].text);
  }
  // connected, those are no news of its own: what failed there stays
  const p = page();
  p.chrome.reply = (m: any) => (m.type === 'status' ? { status: 'connected' } : { status: 'connected', starting: true, error: 'No tab.' });
  const started = startOptions(p.g);
  await started.ready;
  await p.els.try.listeners.click();
  await started.refresh();
  assert.equal(p.els.line.textContent, 'No tab.');
});

test('two presses: the last one decides, whichever answer comes last', async () => {
  const p = page();
  p.chrome.reply = () => ({ status: 'offline', port: 47615 });
  await startOptions(p.g).ready;
  const answers: ((r: any) => void)[] = [];
  p.chrome.reply = () => new Promise((resolve) => answers.push(resolve));
  const presses = [p.els.launch.listeners.click(), p.els.launch.listeners.click()];
  answers[1]({ status: 'connected', port: 47615 });
  await tick();
  answers[0]({ status: 'offline', error: "MoPilot isn't open." });
  await Promise.all(presses);
  assert.equal(p.els.line.textContent, VIEWS.connected.text);
});

test('what is wrong with a code goes with the next press, and once the page is connected', async () => {
  for (const end of ['another press', 'connected']) {
    const p = page();
    p.chrome.reply = () => ({ status: 'unpaired' });
    const started = startOptions(p.g);
    await started.ready;
    p.els.code.value = 'junk';
    p.chrome.reply = () => ({ status: 'unpaired', error: "That isn't a MoPilot pairing code." });
    await p.els.pair.listeners.click();
    assert.equal(p.els.hint.textContent, "That isn't a MoPilot pairing code.");
    p.chrome.reply = () => ({ status: end === 'connected' ? 'connected' : 'unpaired' });
    if (end === 'connected') await started.refresh();
    else await p.els.connect.listeners.click();
    assert.equal(p.els.hint.textContent, '', end);
  }
  // the same answer says the connection came up meanwhile: what is wrong with the code is said all the same
  const p = page();
  p.chrome.reply = () => ({ status: 'offline', port: 47615 });
  await startOptions(p.g).ready;
  p.chrome.reply = () => ({ status: 'connected', error: "That isn't a MoPilot pairing code." });
  await p.els.pair.listeners.click();
  assert.deepEqual([p.els.line.textContent, p.els.hint.textContent], [VIEWS.connected.text, "That isn't a MoPilot pairing code."]);
  // a page opened with an offered code while the connection is up: nothing changed, so the line on it stays until something does
  const opened = page('#pair=junk');
  opened.chrome.reply = () => ({ status: 'connected' });
  const { ready, refresh } = startOptions(opened.g);
  await ready;
  assert.deepEqual(
    [opened.els.line.textContent, opened.els.hint.textContent],
    [VIEWS.connected.text, "That isn't a MoPilot pairing code."],
  );
  opened.chrome.reply = () => ({ status: 'unpaired' });
  await refresh();
  assert.equal(opened.els.hint.textContent, '');
});

test('a connected settings page hears that the connection went, though it asks for nothing by itself', async () => {
  const p = page();
  p.chrome.reply = () => ({ status: 'connected', port: 47615 });
  await startOptions(p.g).ready;
  assert.equal(p.timers.timeouts.length, 0);
  p.chrome.reply = () => ({ status: 'offline', port: 47615 });
  const hear = async (message: any) => {
    p.chrome.runtime.onMessage.fire(message);
    await tick();
    return p.els.line.textContent;
  };
  assert.equal(await hear({ type: 'other' }), VIEWS.connected.text);
  assert.equal(await hear({ type: 'panelEvent', event: { kind: 'tabNotice' } }), VIEWS.connected.text);
  assert.equal(await hear({ type: 'panelEvent', event: { kind: 'status', status: 'offline' } }), VIEWS.offline.text);
  assert.equal(p.els.launch.hidden, false);
});

test('the side panel keeps what a press came to as well, and asks again after one nobody answers, never in Chrome’s words', async () => {
  let reply: (m: any) => any = () => ({ status: 'offline' });
  const p = panelPage({ reply: (m: any) => reply(m) });
  await startSidePanel(p.g).ready;
  const press = async () => {
    p.els['state-act'].listeners.click({ currentTarget: p.els['state-act'] });
    await tick();
  };
  const next = async () => {
    for (const t of p.timers.timeouts.splice(0)) t.f();
    await tick();
  };
  const says = () => [p.els['state-text'].textContent, p.els['state-act'].textContent];
  reply = (m) => ({ status: 'offline', ...(m.type === 'launch' ? { error: 'Open MoPilot from Applications.' } : {}) });
  await press();
  await next();
  assert.deepEqual(says(), ['Open MoPilot from Applications.', 'Open MoPilot']);
  reply = () => ({ status: 'unpaired' });
  await next();
  assert.deepEqual(says(), [STATES.unpaired.text, 'Connect']);
  const warn = mock.method(console, 'warn', () => undefined);
  reply = nobody;
  await press();
  warn.mock.restore();
  assert.deepEqual(says(), [STATES.unpaired.text, 'Connect']);
  assert.equal(p.timers.timeouts.at(-1)!.ms, ASK_AGAIN_MS);
});

test('the side panel keeps its chat while a question goes unanswered, and offers a restart once the background is gone', async () => {
  let up = true;
  const answer = (m: any) => ({ status: 'connected', ...(m.type === 'panel' ? { result: {} } : {}) });
  const p = panelPage({ reply: (m: any) => (up ? answer(m) : silence()) });
  const panel = startSidePanel(p.g);
  await panel.ready;
  await tick();
  assert.equal(p.els.composer.hidden, false);
  p.timers.timeouts.splice(0);
  up = false;
  // several changes heard at once are one missing answer, not several
  for (let i = 0; i < UNANSWERED_MAX; i++) void panel.refresh();
  for (const t of p.timers.timeouts.splice(0)) t.f();
  await tick();
  assert.equal(p.els.composer.hidden, false, 'the chat stays');
  // the user starts a new chat meanwhile: the panel is drawn anew and still asks again
  p.els.new.listeners.click();
  await askAgain(p.timers, 'asked again');
  await unanswered(p.timers, UNANSWERED_MAX - 1);
  assert.equal(p.els.composer.hidden, true);
  assert.equal(p.els['state-title'].textContent, STATES.stopped.title);
  assert.equal(p.els['state-act'].textContent, 'Restart extension');
  p.els['state-act'].listeners.click({ currentTarget: p.els['state-act'] });
  await tick();
  assert.equal(p.chrome.store.local.reopenPage.hash, '');
  assert.deepEqual(p.chrome.log.at(-1), ['runtime.reload']);
});

test('an answer beside a missing one, or after it, proves the background is there', async () => {
  const chrome: any = fakeChromeApi();
  const timers = fakeTimers();
  const drawn: any[] = [];
  const follow = new StatusFollow({ chrome, ...timers }, (r: any) => (drawn.push(r?.status), follow.next(0)));
  const warn = mock.method(console, 'warn', () => undefined);
  for (let i = 0; i < UNANSWERED_MAX; i++) {
    chrome.reply = silence;
    const missing = follow.ask();
    chrome.reply = () => ({ status: 'connected' });
    await follow.ask();
    timers.timeouts.splice(0).forEach((t) => t.f());
    await missing;
  }
  // one missing now and then over the hours doesn't add up
  for (let i = 0; i < UNANSWERED_MAX; i++) {
    chrome.reply = silence;
    const missing = follow.ask();
    timers.timeouts.splice(0).forEach((t) => t.f());
    await missing;
    chrome.reply = () => ({ status: 'connected' });
    await follow.ask();
  }
  warn.mock.restore();
  assert.deepEqual(new Set(drawn), new Set(['connected']));
  assert.equal(follow.unanswered, 0);
  // an answer that says nothing is none
  chrome.reply = () => ({});
  for (let i = 0; i < UNANSWERED_MAX; i++) await follow.ask();
  assert.equal(drawn.at(-1), 'stopped');
});

test('a background slower than the time a question has is shown as it is, never as one that did not start', async () => {
  const p = page();
  const answers: ((r: any) => void)[] = [];
  p.chrome.reply = () => new Promise((resolve) => answers.push(resolve));
  const { refresh } = startOptions(p.g);
  for (let i = 0; i <= UNANSWERED_MAX; i++) {
    await askAgain(p.timers, 'no answer in time');
    answers.shift()!({ status: 'offline', port: 47615 });
    await tick();
    assert.equal(p.els.line.textContent, VIEWS.offline.text);
    const [next, ...more] = p.timers.timeouts.splice(0);
    assert.deepEqual([next.ms, more.length], [FOLLOW_MS.offline, 0], 'followed as any other answer, once');
    void next.f();
    await tick();
  }
  // of two questions the newer one's answer stays, though the older one's comes last
  void refresh();
  await tick();
  const [older, newer] = answers.splice(0);
  newer({ status: 'connected', port: 47615 });
  await tick();
  older({ status: 'offline', port: 47615 });
  await tick();
  assert.equal(p.els.line.textContent, VIEWS.connected.text);
});
