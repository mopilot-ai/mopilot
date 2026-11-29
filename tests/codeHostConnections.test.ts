// Settings → Connectors → Code hosts (src/components/pages/settings/CodeHostConnections.tsx): the kinds main offers, a token pasted once and sent to main, connected accounts as their last four characters, and every failure said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement } from 'react';
import { render, click, type, flush } from './support/shell-chrome-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';

const toasts: unknown[][] = [];
const calls: unknown[][] = [];
const BITBUCKET = {
  provider: 'bitbucket',
  name: 'Bitbucket',
  host: null,
  user: { label: 'Atlassian account email', optional: true },
  token: { label: 'Bitbucket API token' },
  help: 'Create an API token.',
};
const MANY = {
  provider: 'many',
  name: 'Many',
  host: { label: 'Host', placeholder: 'host.example' },
  user: { label: 'Username' },
  token: { label: 'Token' },
  help: 'Help.',
};
let kinds: () => Promise<any[]> = async () => [BITBUCKET];
let accounts: any[] = [];
let list: () => Promise<any[]> = async () => accounts;
let connect: (input: any) => Promise<any> = async (input) => {
  accounts = [
    { provider: input.provider, key: input.host || 'bitbucket.org', user: input.user || null, name: 'Me', last4: input.token.slice(-4) },
  ];
  return { ok: true, key: 'bitbucket.org', name: 'Me' };
};
let disconnect: (key: string) => Promise<any> = async () => ((accounts = []), { ok: true });
stubStore({ toast: (...a: unknown[]) => toasts.push(a) });
installNativeStub({
  codeHosts: {
    kinds: () => kinds(),
    list: () => list(),
    connect: (input: any) => (calls.push(['connect', input]), connect(input)),
    disconnect: (key: string) => (calls.push(['disconnect', key]), disconnect(key)),
  },
});
const { CodeHostConnections } = await import('../src/components/pages/settings/CodeHostConnections.tsx');
const input = (host: Element, label: string) => host.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;

test('a pasted token connects through main; connected shows its last four characters, and Disconnect forgets it', async () => {
  const v = await render(createElement(CodeHostConnections));
  await flush();
  assert.equal(input(v.host, 'Bitbucket API token').type, 'password');
  assert.equal(input(v.host, 'Atlassian account email').placeholder, 'Atlassian account email (optional)');
  assert.match(v.host.textContent ?? '', /Create an API token\. It is kept encrypted on this computer\./);
  const button = () => v.host.querySelector('.btn.primary') as HTMLButtonElement;
  assert.equal(button().disabled, true);
  await type(input(v.host, 'Atlassian account email'), ' me@example.com ');
  await type(input(v.host, 'Bitbucket API token'), ' ATATT-abcd ');
  await click(button());
  await flush();
  assert.deepEqual(calls.at(-1), ['connect', { provider: 'bitbucket', host: '', user: 'me@example.com', token: 'ATATT-abcd' }]);
  assert.deepEqual(toasts.at(-1), ['Connected to Bitbucket as Me', 'success']);
  assert.match(v.host.textContent ?? '', /Bitbucket · bitbucket\.org/);
  assert.match(v.host.textContent ?? '', /Connected as Me with the token ending in abcd/);
  // a host kind with one host is connected once: its form is gone
  assert.equal(input(v.host, 'Bitbucket API token'), null);
  await click(v.host.querySelector('.btn.sm'));
  await flush();
  assert.deepEqual(calls.at(-1), ['disconnect', 'bitbucket.org']);
  assert.ok(input(v.host, 'Bitbucket API token'));
  await v.unmount();
});

test('a host kind with many hosts asks for the host and the user, and can add another', async () => {
  kinds = async () => [MANY];
  accounts = [
    { provider: 'many', key: 'one.example', user: 'u', name: null, last4: 'wxyz' },
    { provider: 'gone', key: 'x.example', user: null, name: null, last4: '1234' },
  ];
  const v = await render(createElement(CodeHostConnections));
  await flush();
  assert.match(v.host.textContent ?? '', /Many · one\.example/);
  assert.match(v.host.textContent ?? '', /gone · x\.example/);
  assert.match(v.host.textContent ?? '', /Connected with the token ending in wxyz/);
  assert.equal(input(v.host, 'Host').placeholder, 'host.example');
  const button = v.host.querySelector('.btn.primary') as HTMLButtonElement;
  await type(input(v.host, 'Token'), 'tok');
  assert.equal(button.disabled, true, 'no host yet');
  await type(input(v.host, 'Host'), 'two.example');
  assert.equal(button.disabled, true, 'no user yet');
  await type(input(v.host, 'Username'), 'me');
  connect = async () => ({ ok: true, key: 'two.example', name: null });
  input(v.host, 'Token').dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await flush();
  assert.deepEqual(toasts.at(-1), ['Connected to Many', 'success']);
  assert.ok(input(v.host, 'Host'), 'another can be added');
  await v.unmount();
});

test('a section closed before main answers sets nothing', async () => {
  accounts = [];
  let answer = (_: any[]) => {};
  kinds = () => new Promise((resolve) => (answer = resolve));
  const v = await render(createElement(CodeHostConnections));
  await v.unmount();
  answer([BITBUCKET]);
  await flush();
  assert.equal(v.host.textContent, '');
  kinds = async () => [BITBUCKET];
});

test('a refused or failing connect, an unreadable list and a failed disconnect each say so', async () => {
  kinds = async () => [BITBUCKET];
  accounts = [];
  for (const [answer, said] of [
    [async () => ({ ok: false, error: 'Bitbucket refused that access token.' }), ['Bitbucket refused that access token.', 'error']],
    [async () => Promise.reject(new Error('down')), ["Couldn't connect Bitbucket: down", 'error']],
  ] as const) {
    connect = answer as any;
    const v = await render(createElement(CodeHostConnections));
    await flush();
    await type(input(v.host, 'Bitbucket API token'), 'tok');
    await click(v.host.querySelector('.btn.primary'));
    await flush();
    assert.deepEqual(toasts.at(-1), said);
    await v.unmount();
  }
  // Enter with nothing typed connects nothing
  const idle = await render(createElement(CodeHostConnections));
  await flush();
  const before = calls.length;
  input(idle.host, 'Bitbucket API token').dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await flush();
  assert.equal(calls.length, before);
  await idle.unmount();
  kinds = () => Promise.reject(new Error('main is down'));
  const broken = await render(createElement(CodeHostConnections));
  await flush();
  assert.deepEqual(toasts.at(-1), ["Couldn't read the code-host connections: main is down", 'error']);
  assert.equal(broken.host.textContent, '');
  await broken.unmount();
  kinds = async () => [];
  const none = await render(createElement(CodeHostConnections));
  await flush();
  assert.equal(none.host.textContent, '');
  await none.unmount();
  kinds = async () => [BITBUCKET];
  accounts = [{ provider: 'bitbucket', key: 'bitbucket.org', user: null, name: null, last4: 'abcd' }];
  disconnect = () => Promise.reject(new Error('gone'));
  const v = await render(createElement(CodeHostConnections));
  await flush();
  await click(v.host.querySelector('.btn.sm'));
  await flush();
  assert.deepEqual(toasts.at(-1), ["Couldn't disconnect bitbucket.org: gone", 'error']);
  disconnect = async () => ({ ok: true });
  list = () => Promise.reject(new Error('lost'));
  await click(v.host.querySelector('.btn.sm'));
  await flush();
  assert.deepEqual(toasts.at(-1), ["Couldn't read the code-host connections: lost", 'error']);
  await v.unmount();
});
