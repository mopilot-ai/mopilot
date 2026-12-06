// Claude reset cards: the offers Anthropic returns and the safe redemption behavior around them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { deferred } from './support/async-scenarios.ts';
import { claudeOffer, claudeReply, click, fixture, focus, host, mount, unmount, ClaudeResetCards } from './support/reset-cards-kit.ts';

test('Claude reset cards show offers and redeem one only after confirmation', async () => {
  const f = fixture();
  await mount(ClaudeResetCards);
  assert.match(host.textContent!, /c@test/);
  assert.match(host.textContent!, /Full reset.*Refills the 5-hour and weekly limits.*1 reset left.*Expires/);
  assert.deepEqual(f.claudeResetReads, ['c']);
  await click('Use reset');
  assert.match(f.confirmations[0], /Full reset.*c@test.*cannot be undone/);
  assert.deepEqual(f.claudeConsumes[0], ['c', { program: 'cedar_ember', grantId: 'cedar-1' }]);
  assert.match(f.toasts[0][0], /Usage limits reset/);
  assert.equal(f.toasts[0][1], 'success');
  assert.equal(f.claudeResetReads.length, 2);
  await click('Open Claude Usage');
  assert.deepEqual(f.opened, ['https://claude.ai/settings/usage']);
});

test('cancelling the confirmation spends nothing', async () => {
  const f = fixture({ confirmed: false });
  await mount(ClaudeResetCards);
  await click('Use reset');
  assert.equal(f.claudeConsumes.length, 0);
  assert.equal(f.toasts.length, 0);
});

test('a reset offered before the limit warns, and one at the limit does not', async () => {
  for (const [atLimit, warning] of [
    [false, true],
    [true, false],
  ] as const) {
    const f = fixture({ claudeReply: claudeReply([claudeOffer({ useRequiresLimit: true, atLimit })]) });
    await mount(ClaudeResetCards);
    await click('Use reset');
    assert.equal(f.confirmations[0].includes('haven’t reached a limit yet'), warning);
    await unmount();
  }
});

test('a signed-out Claude login asks for a sign-in instead of inventing cards', async () => {
  const f = fixture({ claude: null });
  await mount(ClaudeResetCards);
  assert.match(host.textContent!, /Sign in to Claude Code/);
  assert.deepEqual(f.claudeResetReads, []);
  await click('Open Claude Usage');
  assert.deepEqual(f.opened, ['https://claude.ai/settings/usage']);
});

test('no offers, an error and retry are distinct states', async () => {
  fixture({
    claudeReply: claudeReply([], { nextAvailableAt: 4e9 }),
  });
  await mount(ClaudeResetCards);
  assert.match(host.textContent!, /No resets available.*Next reset available/);
  await unmount();

  const f = fixture({ claudeRead: async () => Promise.reject('Offline') });
  await mount(ClaudeResetCards);
  assert.match(host.textContent!, /Could not load reset cards.*Offline/);
  assert.doesNotMatch(host.textContent!, /No resets available/);
  f.claudeRead = async () => claudeReply();
  await click('Retry');
  assert.match(host.textContent!, /Full reset/);
});

test('a failed usage refresh offers a retry and keeps the cards visible', async () => {
  const f = fixture({ refreshClaude: async () => Promise.reject(new Error('Offline')) });
  await mount(ClaudeResetCards);
  await focus();
  assert.match(host.textContent!, /Could not refresh usage.*Offline/);
  assert.match(host.textContent!, /Full reset/);
  const before = f.claudeReasons.length;
  await click('Retry');
  assert.ok(f.claudeReasons.length > before);
});

test('an error without a message still says reset cards are unavailable', async () => {
  fixture({ claudeRead: async () => ({ state: 'error', offers: [] }) });
  await mount(ClaudeResetCards);
  assert.match(host.textContent!, /Reset cards are unavailable/);
});

test('a card without an expiry shows its remaining count and no Expires line', async () => {
  fixture({ claudeReply: claudeReply([claudeOffer({ expiresAt: null, resetsLeft: 2 })]) });
  await mount(ClaudeResetCards);
  assert.match(host.textContent!, /2 resets left/);
  assert.doesNotMatch(host.textContent!, /Expires/);
});

test('an unusable card shows its reason and offers no button', async () => {
  fixture({
    claudeReply: claudeReply([claudeOffer({ usableNow: false, reason: 'Can’t be used while you’re at another limit' })]),
  });
  await mount(ClaudeResetCards);
  assert.match(host.textContent!, /Can’t be used while you’re at another limit/);
  assert.equal(
    [...host.querySelectorAll('button')].some((b) => b.textContent === 'Use reset'),
    false,
  );
});

test('known Claude outcomes say what happened and refresh cards and usage', async () => {
  for (const [outcome, message] of [
    ['reset', 'Usage limits reset'],
    ['not_limited', 'do not need a reset'],
    ['already_used', 'already used'],
    ['cooldown', 'cooling down'],
    ['ineligible', 'not available for this login'],
    ['unavailable', 'could not be used'],
  ]) {
    const f = fixture({ claudeOutcome: outcome });
    await mount(ClaudeResetCards);
    await click('Use reset');
    assert.match(f.toasts[0][0], new RegExp(message));
    assert.equal(f.claudeResetReads.length, 2);
    assert.equal(f.claudeReasons.at(-1), 'now');
    await unmount();
  }
});

test('an uncertain banked-card failure keeps a retry that reuses the same request without another confirmation', async () => {
  const f = fixture();
  let calls = 0;
  f.claudeConsume = async () => {
    if (++calls === 1) throw new Error('Timed out');
    return { outcome: 'reset', nextAvailableAt: null, resetsLeft: 0, cleared: [], weeklyResetsAt: null };
  };
  await mount(ClaudeResetCards);
  await click('Use reset');
  assert.match(host.textContent!, /Reset result needs confirmation/);
  assert.equal(f.confirmations.length, 1);
  await click('Retry reset');
  assert.equal(f.claudeConsumes.length, 2);
  assert.deepEqual(f.claudeConsumes[0], f.claudeConsumes[1]);
  assert.equal(f.confirmations.length, 1);
  assert.match(f.toasts.at(-1)![0], /Usage limits reset/);
});

test('a failed weekly-five-hour reset has no unsafe retry', async () => {
  const f = fixture({
    claudeReply: claudeReply([claudeOffer({ id: 'juniper_tide', program: 'juniper_tide', grantId: null, label: '5-hour limit reset' })]),
    claudeConsume: async () => Promise.reject(new Error('Claude’s reset service did not answer.')),
  });
  await mount(ClaudeResetCards);
  await click('Use reset');
  assert.doesNotMatch(host.textContent!, /Reset result needs confirmation/);
  assert.match(f.toasts[0][0], /did not answer/);
});

test('the entry and focus reads refresh usage and cards without remounting', async () => {
  const f = fixture();
  await mount(ClaudeResetCards);
  const reads = f.claudeResetReads.length;
  await act(async () => window.dispatchEvent(new window.Event('focus')));
  assert.equal(f.claudeResetReads.length, reads + 1);
  await act(async () => window.dispatchEvent(new window.Event('focus')));
  assert.equal(f.claudeResetReads.length, reads + 2);
});

test('a slow read that lands after unmount changes nothing', async () => {
  const pending = deferred();
  fixture({ claudeRead: () => pending.promise });
  await mount(ClaudeResetCards);
  await unmount();
  await act(async () => pending.resolve(claudeReply()));
});

test('a second click before the pending state renders spends only one reset', async () => {
  const pending = deferred();
  const f = fixture({ claudeConsume: () => pending.promise });
  await mount(ClaudeResetCards);
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Use reset')!;
  await act(async () => {
    button.click();
    button.click();
  });
  assert.equal(f.claudeConsumes.length, 1);
  await act(async () => pending.resolve({ outcome: 'reset', nextAvailableAt: null, resetsLeft: 0, cleared: [], weeklyResetsAt: null }));
});

test('a click while a card read is running spends nothing', async () => {
  const pending = deferred();
  const f = fixture();
  await mount(ClaudeResetCards);
  f.claudeRead = () => pending.promise;
  await focus();
  await click('Use reset');
  assert.equal(f.claudeConsumes.length, 0);
  await act(async () => pending.resolve(claudeReply()));
});
