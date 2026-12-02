// src/components/harness/basic/BasicAccountCard.tsx and AccountHead.tsx: a basic harness's Settings account as Claude Code's card reads.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render } from './support/shell-chrome-kit.ts';

// the harness's mark is its own component (HarnessPicker.tsx pulls the terminal's stylesheet in): a stand-in with the same slot
mock.module('../src/components/harnessPicker/HarnessPicker.tsx', {
  namedExports: {
    BasicHarnessIcon: ({ id }: { id: string }) => h('i', { className: 'harness-icon', 'data-mark': id }),
  },
});
const { BasicAccountCard } = await import('../src/components/harness/basic/BasicAccountCard.tsx');
const { AccountHead } = await import('../src/components/harness/AccountHead.tsx');

test('email and plan: initials avatar, the email, the plan under it, the buttons beside; never "Signed in"', async () => {
  const r = await render(
    h(BasicAccountCard, {
      id: 'agy',
      email: 'dana@x.co',
      plan: 'Starter',
      actions: h('button', null, 'Switch account'),
    }),
  );
  assert.equal(r.host.querySelector('.profile-avatar')!.textContent, 'DA');
  assert.equal(r.host.querySelector('.acct-card-name')!.textContent, 'dana@x.co');
  assert.equal(r.host.querySelector('.acct-card-sub')!.textContent, 'Starter');
  assert.equal(r.host.querySelector('.acct-card-actions button')!.textContent, 'Switch account');
  assert.equal(r.host.querySelector('.acct-card')!.getAttribute('data-account'), 'acp:agy');
  assert.ok(!r.host.textContent!.includes('Signed in'));
  await r.unmount();
});

test('plan only: the plan is the name and the harness mark the avatar', async () => {
  const r = await render(h(BasicAccountCard, { id: 'agy', email: null, plan: 'Starter' }));
  assert.equal(r.host.querySelector('.acct-card-name')!.textContent, 'Starter');
  assert.equal(r.host.querySelector('.acct-card-sub'), null);
  assert.equal(r.host.querySelector('.profile-avatar'), null);
  assert.equal(r.host.querySelector('.acct-card-head > .harness-icon')!.getAttribute('data-mark'), 'agy');
  assert.equal(r.host.querySelector('.acct-card-actions'), null);
  await r.unmount();
  // email without a plan: just the email
  const e = await render(h(BasicAccountCard, { id: 'agy', email: 'a@b.co', plan: null }));
  assert.equal(e.host.querySelector('.acct-card-sub'), null);
  await e.unmount();
  // neither: an empty name, never reached by the page
  const n = await render(h(BasicAccountCard, { id: 'agy', email: null, plan: null }));
  assert.equal(n.host.querySelector('.acct-card-name')!.textContent, '');
  await n.unmount();
});

test('the head says what it is given: a tone on the line under the name, an empty line kept', async () => {
  const r = await render(h(AccountHead, { avatar: h('i'), name: 'N', sub: '', subTone: 'warn' }));
  assert.equal(r.host.querySelector('.acct-card-sub')!.className, 'acct-card-sub acct-status warn');
  await r.unmount();
});
