// CM-Z46: the strip above the composer for a tab held in the user's Chrome (chrome_request_signin) is fed by main's real hold, not by the
// guess the steps give; one sign-in is one strip, "Open tab" has Chrome bring the held tab forward, and "Done, continue" ends the hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, act, createElement, render, call, turnOf, view, HandoffStrip } from './support/handoff-strip-kit.ts';
import { CHROME_HOST } from '../shared/browser.mjs';

const KEY = JSON.stringify(['host', CHROME_HOST, 'tab_c1']);
/** The chat's tab view as main sends it for a tab held in the user's Chrome. */
const held = (o: any = {}) =>
  view('tab_c1', KEY, {
    hostId: CHROME_HOST,
    origin: 'https://github.com',
    signin: { reason: 'Sign in to open the repository', credential: true, since: 7 },
    ...o,
  });
const button = (el: HTMLElement, label: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent === label || b.getAttribute('aria-label') === label)!;
const ended = (calls: any[][]) => calls.filter(([name]) => name !== 'failed');

test('CM-Z46: a tab held in the user’s Chrome shows "Your turn in Chrome · Sign in to <site>" from the hold, with the hand-off tool’s own words as the reason', async () => {
  // the turn ended on the hand-off call: no steps to guess from but the call itself
  fixture.state = {
    ...turnOf(call('request_signin', { tabId: 12 }, 'Handed 12 to the user ("Sign in to github.com").', 'mopilot_chrome')),
    agentTabs: { chat: [held()] },
  };
  const el = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  assert.equal(el.querySelector('.handoff-strip .elsewhere-title')!.textContent, 'Your turn in Chrome · Sign in to github.com');
  assert.equal(el.querySelector('.elsewhere-body')!.textContent, 'Sign in to open the repository');
  assert.equal(el.querySelector('.handoff-strip')!.getAttribute('data-reason'), 'signIn');
  // a page that asks for no credential is the step on the site, a check the CAPTCHA
  fixture.state = {
    ...fixture.state,
    agentTabs: { chat: [held({ signin: { reason: 'Approve the login', credential: false, since: 8 } })] },
  };
  const step = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  assert.equal(step.querySelector('.elsewhere-title')!.textContent, 'Your turn in Chrome · Finish the step on github.com');
  fixture.state = {
    ...fixture.state,
    agentTabs: { chat: [held({ signin: { reason: 'Complete the CAPTCHA', credential: false, since: 9 } })] },
  };
  const check = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  assert.equal(check.querySelector('.elsewhere-title')!.textContent, 'Your turn in Chrome · Solve the CAPTCHA');
  // a page with no site to name (a local file)
  fixture.state = {
    ...fixture.state,
    agentTabs: { chat: [held({ origin: null, signin: { reason: '', credential: false, since: 10 } })] },
  };
  const file = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  assert.equal(file.querySelector('.elsewhere-title')!.textContent, 'Your turn in Chrome · Finish the step on the page');
  assert.equal(file.querySelector('.elsewhere-body'), null);
});

test('CM-Z46: one sign-in is one strip: the hold replaces the guess a navigation to a sign-in page gives', async () => {
  const guess = call(
    'navigate',
    { tabId: 12, url: 'https://accounts.google.com/x' },
    'Navigated tab_c1 to https://accounts.google.com/x (Sign in).',
    'mopilot_chrome',
  );
  fixture.state = { ...turnOf(guess), agentTabs: {} };
  const guessed = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  assert.equal(guessed.querySelectorAll('.handoff-strip').length, 1, 'with no hold the guess stands');
  fixture.state = { ...turnOf(guess), agentTabs: { chat: [held({ origin: 'https://accounts.google.com' })] } };
  const el = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  assert.equal(el.querySelectorAll('.handoff-strip').length, 1);
  assert.equal(el.querySelector('.elsewhere-title')!.textContent, 'Your turn in Chrome · Sign in to accounts.google.com');
});

test('CM-Z46: Open tab has Chrome bring the held tab forward (never opens its address again); a Chrome that cannot says so', async () => {
  fixture.state = { ...turnOf(call('request_signin', { tabId: 12 }, 'Handed.', 'mopilot_chrome')), agentTabs: { chat: [held()] } };
  const el = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  await act(async () => button(el, 'Open tab').click());
  assert.deepEqual(fixture.calls, [['signinOpen', 'chat', KEY]]);
  fixture.calls = [];
  fixture.openOk = false;
  await act(async () => button(el, 'Open tab').click());
  assert.deepEqual(
    fixture.calls.map((c: any[]) => c[0]),
    ['signinOpen', 'failed'],
  );
  assert.equal(fixture.calls[1][1], "Couldn't open the tab");
  assert.equal(
    fixture.calls.some((c: any[]) => c[0] === 'openExternal' || c[0] === 'openAgentBrowserTab'),
    false,
  );
});

test('CM-Z46: Done, continue ends the hold by its key; with the hold already gone it tells the agent in a message; the strip leaves with the hold', async () => {
  fixture.state = { ...turnOf(call('request_signin', { tabId: 12 }, 'Handed.', 'mopilot_chrome')), agentTabs: { chat: [held()] } };
  const el = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  await act(async () => button(el, 'Done, continue').click());
  assert.deepEqual(fixture.calls, [['signinDone', 'chat', KEY]]);
  assert.equal(el.querySelector('.handoff-strip'), null);
  // main no longer held it (the user replied meanwhile): the agent is told in a message, saying Chrome
  fixture.calls = [];
  fixture.signinOk = false;
  const again = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  await act(async () => button(again, 'Done, continue').click());
  assert.deepEqual(ended(fixture.calls)[1], [
    'sendMessage',
    'chat',
    "I'm done in Chrome. Continue the task from where you handed it to me, and check the page again first.",
    [],
    { human: true },
  ]);
  // the hold ended in main: the view lists no held tab and the strip is gone
  const gone = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  assert.ok(gone.querySelector('.handoff-strip'));
  await act(async () => fixture.update({ agentTabs: {} }));
  assert.equal(gone.querySelector('.handoff-strip'), null);
});

test('CM-Z63: the agent’s request for a tab is the same strip: what it is for, Open tab brings Chrome’s page forward, and the answer is given there', async () => {
  fixture.calls = [];
  fixture.state = {
    ...turnOf(),
    agentTabs: {
      chat: [held({ origin: null, signin: { reason: 'I need the draft you have open', credential: false, since: 11, share: true } })],
    },
  };
  const el = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  assert.equal(el.querySelector('.handoff-strip .elsewhere-title')!.textContent, 'Share a tab in Chrome');
  assert.equal(el.querySelector('.elsewhere-body')!.textContent, 'I need the draft you have open');
  assert.deepEqual(
    [...el.querySelectorAll('button')].map((b) => b.textContent || b.getAttribute('aria-label')),
    ['Open tab', 'Dismiss'],
    'no "Done, continue": the user answers in Chrome',
  );
  await act(async () => button(el, 'Open tab').click());
  assert.deepEqual(ended(fixture.calls), [['signinOpen', 'chat', KEY]]);
});

test('CM-Z46: Dismiss hides one hold, and the next hold (a new start) shows again', async () => {
  fixture.state = { ...turnOf(call('request_signin', { tabId: 12 }, 'Handed.', 'mopilot_chrome')), agentTabs: { chat: [held()] } };
  const el = await render(createElement(HandoffStrip, { threadId: 'chat' }));
  await act(async () => button(el, 'Dismiss').click());
  assert.equal(el.querySelector('.handoff-strip'), null);
  await act(async () => fixture.update({ agentTabs: { chat: [held({ signin: { reason: 'again', credential: true, since: 99 } })] } }));
  assert.ok(el.querySelector('.handoff-strip'));
});
