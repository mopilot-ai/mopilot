// Settings → Connections → Jira (src/components/pages/settings/JiraConnection.tsx): the user gives their site, email (Cloud) and token, which go to main and are never shown again; connected, it shows the site and the token's last four characters and disconnects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement } from 'react';
import { render, click, type, flush } from './support/shell-chrome-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const toasts: unknown[][] = [];
const calls: unknown[][] = [];
let status = { connected: false, site: null as string | null, last4: null as string | null };
let connect: (...a: string[]) => any = async () => ({ ok: true, name: 'Ada' });
let readStatus: () => Promise<typeof status> = async () => status;
let disconnectImpl: () => Promise<unknown> = async () => ((status = { connected: false, site: null, last4: null }), { ok: true });
stubStore({ toast: (...a: unknown[]) => toasts.push(a) });
installNativeStub({
  jira: {
    status: () => readStatus(),
    connect: async (site: string, email: string, token: string) => {
      calls.push(['connect', site, email, token]);
      const r = await connect(site, email, token);
      if (r.ok) status = { connected: true, site, last4: token.slice(-4) };
      return r;
    },
    disconnect: () => (calls.push(['disconnect']), disconnectImpl()),
  },
});
const { JiraConnection } = await import('../src/components/pages/settings/JiraConnection.tsx');
const field = (host: HTMLElement, label: string) => host.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;

test('site, email and token connect through main; connected shows the site and last four, and Disconnect forgets it', async () => {
  const v = await render(createElement(JiraConnection));
  await flush();
  assert.equal(field(v.host, 'Jira token').type, 'password');
  assert.equal((v.host.querySelector('.btn.primary') as HTMLButtonElement).disabled, true, 'no site or token yet');
  await type(field(v.host, 'Jira site'), ' https://acme.atlassian.net ');
  await type(field(v.host, 'Jira account email'), ' ada@acme.com ');
  await type(field(v.host, 'Jira token'), ' tok-1234 ');
  await click(v.host.querySelector('.btn.primary'));
  await flush();
  assert.deepEqual(calls, [['connect', 'https://acme.atlassian.net', 'ada@acme.com', 'tok-1234']]);
  assert.deepEqual(toasts.at(-1), ['Connected to Jira as Ada', 'success']);
  assert.match(v.host.textContent ?? '', /Connected to https:\/\/acme\.atlassian\.net with the token ending in 1234/);
  await click(v.host.querySelector('.btn.sm'));
  await flush();
  assert.ok(field(v.host, 'Jira site'));
  await v.unmount();
});

test('a token Jira refuses, a connect that throws, an unnamed account, and Enter each behave', async () => {
  for (const [answer, said] of [
    [async () => ({ ok: false, error: 'Jira refused the token.' }), ['Jira refused the token.', 'error']],
    [async () => Promise.reject(new Error('down')), ["Couldn't connect Jira: down", 'error']],
    [async () => ({ ok: true, name: '' }), ['Connected to Jira', 'success']],
  ] as const) {
    status = { connected: false, site: null, last4: null };
    connect = answer as any;
    const v = await render(createElement(JiraConnection));
    await flush();
    const before = calls.length;
    field(v.host, 'Jira token').dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    assert.equal(calls.length, before, 'Enter with nothing typed connects nothing');
    await type(field(v.host, 'Jira site'), 'https://acme.atlassian.net');
    await type(field(v.host, 'Jira token'), 'pat');
    field(v.host, 'Jira site').dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    assert.deepEqual(toasts.at(-1), said);
    await v.unmount();
  }
});

test('a status that can’t be read, and a disconnect that fails, each say so', async () => {
  readStatus = () => Promise.reject(new Error('main is down'));
  const broken = await render(createElement(JiraConnection));
  await flush();
  assert.deepEqual(toasts.at(-1), ["Couldn't read the Jira connection: main is down", 'error']);
  assert.equal(broken.host.textContent, '');
  await broken.unmount();
  readStatus = async () => status;
  status = { connected: true, site: 'https://acme.atlassian.net', last4: 'wxyz' };
  const v = await render(createElement(JiraConnection));
  await flush();
  disconnectImpl = () => Promise.reject(new Error('gone'));
  await click(v.host.querySelector('.btn.sm'));
  await flush();
  assert.deepEqual(toasts.at(-1), ["Couldn't disconnect Jira: gone", 'error']);
  await v.unmount();
});
