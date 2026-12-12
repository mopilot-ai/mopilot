// Claude Code's account card, while credits or a key bill its chats: its own signed-in subscription is said, and "Use it" goes back to it.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { mount, click, byText } from './support/harness-ui-kit.ts';

const { createElement: h } = await import('react');
let key: any = null;
let paid = 0;
mock.module('../src/session/harness/billing.ts', {
  namedExports: { useClaudeKey: () => key, payWithClaudeSubscription: async () => void (paid += 1) },
});
const { OwnSubscription } = await import('../src/components/harness/claude/OwnSubscription.tsx');

const login = (extra: any = {}) => ({ id: 'default', harness: 'claude', ownPlan: 'Claude Max 20×', ...extra }) as any;
const note = (r: { host: Element }) => r.host.querySelector('.acct-own-sub');

test('credits or a key bill the chats: the signed-in subscription is named, and Use it goes back to it', async () => {
  for (const mode of ['mopilot', 'apiKey', 'routed']) {
    key = { mode };
    paid = 0;
    const r = await mount(h(OwnSubscription, { account: login() }));
    assert.match(note(r)!.textContent!, /^Claude Max 20× is signed in, not in use\.\s*Use it$/, mode);
    await click(byText(r.host, 'button', 'Use it'));
    assert.equal(paid, 1, mode);
    await r.unmount();
  }
});

test('nothing to say on the subscription itself, before the setting is read, or for a login with no subscription', async () => {
  key = { mode: 'subscription' };
  const r = await mount(h(OwnSubscription, { account: login() }));
  assert.equal(note(r), null);
  key = null;
  await r.render(h(OwnSubscription, { account: login() }));
  assert.equal(note(r), null);
  key = { mode: 'mopilot' };
  await r.render(h(OwnSubscription, { account: login({ ownPlan: undefined }) }));
  assert.equal(note(r), null);
  await r.unmount();
});
