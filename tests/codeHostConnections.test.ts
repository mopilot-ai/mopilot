// Settings → Connectors → Apps, the code hosts (src/components/pages/settings/CodeHostConnections.tsx): a row for each kind main offers and one for each account; the dialog's fields come from the kind, and Disconnect asks first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement } from 'react';
import { render, click, flush } from './support/shell-chrome-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';
import { alert, button, dialog, disconnect, enter, field, fill, inDialog, link, question } from './support/connect-dialog.ts';

const toasts: unknown[][] = [];
const calls: unknown[][] = [];
const BITBUCKET = {
  provider: 'bitbucket',
  name: 'Bitbucket',
  host: null,
  user: { label: 'Atlassian account email', optional: true },
  token: { label: 'Bitbucket API token' },
  help: 'Scopes: read.',
  link: 'https://id.example/tokens',
};
const MANY = {
  provider: 'many',
  name: 'Many',
  host: { label: 'Host', placeholder: 'host.example' },
  user: null,
  token: { label: 'Token' },
  help: 'Scopes: all.',
  link: 'https://{host}/tokens',
};
let kinds: () => Promise<any[]> = async () => [BITBUCKET];
let accounts: any[] = [];
let list: () => Promise<any[]> = async () => accounts;
let connect: (input: any) => Promise<any> = async (input) => {
  accounts = [
    ...accounts,
    {
      provider: input.provider,
      key: input.host || 'bitbucket.org',
      user: null,
      name: 'Me',
      last4: 'abcd',
    },
  ];
  return { ok: true, key: 'bitbucket.org', name: 'Me' };
};
let drop: (key: string) => Promise<any> = async (key) => ((accounts = accounts.filter((a) => a.key !== key)), { ok: true });
stubStore({ toast: (...a: unknown[]) => toasts.push(a) });
installNativeStub({
  codeHosts: {
    kinds: () => kinds(),
    list: () => list(),
    connect: (input: any) => (calls.push(['connect', input]), connect(input)),
    disconnect: (key: string) => (calls.push(['disconnect', key]), drop(key)),
  },
});
await import('../src/lib/native/codeHosts.ts');
const { CodeHostConnections } = await import('../src/components/pages/settings/CodeHostConnections.tsx');

const mounted = async () => {
  const v = await render(createElement(CodeHostConnections));
  await flush();
  return v;
};

test('a host kind with one host connects through its dialog, then only its account row stays', async () => {
  const v = await mounted();
  assert.equal(v.host.textContent, 'BitbucketPull requests and issues.Connect');
  await click(button('Connect Bitbucket'));
  assert.match(dialog()!.textContent!, /Atlassian account email \(optional\)/);
  assert.match(dialog()!.textContent!, /Scopes: read\./);
  assert.equal(field('Bitbucket API token').type, 'password');
  assert.equal(link(), 'https://id.example/tokens');
  assert.equal(inDialog('Connect').disabled, true);
  await fill({ 'Bitbucket API token': ' ATATT ' });
  await enter(field('Bitbucket API token'));
  assert.deepEqual(calls.at(-1), ['connect', { provider: 'bitbucket', host: '', user: '', token: 'ATATT' }]);
  assert.deepEqual(toasts.at(-1), ['Connected to Bitbucket as Me', 'success']);
  assert.equal(v.host.textContent, 'BitbucketMe · bitbucket.orgDisconnect');
  await click(button('Disconnect Bitbucket'));
  assert.match(question()!.textContent!, /Disconnect Bitbucket\?/);
  await click([...question()!.querySelectorAll('button')].find((b) => b.textContent === 'Cancel'));
  await disconnect('Bitbucket');
  assert.deepEqual(calls.at(-1), ['disconnect', 'bitbucket.org']);
  assert.ok(button('Connect Bitbucket'));
  await v.unmount();
});

test('a host kind with many hosts keeps its Connect row, one row per account, and links to the host typed', async () => {
  kinds = async () => [MANY];
  accounts = [
    {
      provider: 'many',
      key: 'one.example',
      user: 'u',
      name: null,
      last4: 'wxyz',
    },
    {
      provider: 'many',
      key: 'two.example',
      user: null,
      name: 'Bo',
      last4: '1234',
    },
    {
      provider: 'gone',
      key: 'x.example',
      user: null,
      name: null,
      last4: '1234',
    },
  ];
  const v = await mounted();
  assert.equal(v.host.textContent, 'Manyone.exampleDisconnectManyBo · two.exampleDisconnectManyPull requests and issues.Connect');
  await click(button('Connect Many'));
  assert.equal(link(), null, 'no page before the host is typed');
  assert.equal(field('Host').placeholder, 'host.example');
  await fill({ Token: 'tok' });
  assert.equal(inDialog('Connect').disabled, true, 'no host yet');
  await fill({ Host: ' three.example ' });
  assert.equal(link(), 'https://three.example/tokens');
  // a pasted address is read as its host
  await fill({ Host: 'https://three.example/team/repo' });
  assert.equal(link(), 'https://three.example/tokens');
  await fill({ Host: 'https://' });
  assert.equal(link(), null);
  await fill({ Host: 'three.example' });
  connect = async () => ({
    ok: false,
    error: 'three.example refused that access token.',
  });
  await click(inDialog('Connect'));
  await flush();
  assert.equal(alert(), 'three.example refused that access token.');
  await click(inDialog('Cancel'));
  await disconnect('Many (two.example)');
  assert.deepEqual(calls.at(-1), ['disconnect', 'two.example']);
  assert.ok(!v.host.textContent!.includes('two.example'));
  await v.unmount();
});

test('an unreadable list and a failed disconnect each say so; a section closed early sets nothing', async () => {
  kinds = () => Promise.reject(new Error('main is down'));
  const broken = await mounted();
  assert.equal(broken.host.querySelector('[role=alert]')?.textContent, 'Couldn’t read this connection: main is down');
  kinds = async () => [BITBUCKET];
  await click(button('Try again: Code hosts'));
  await flush();
  assert.equal(broken.host.querySelector('[role=alert]'), null, 'Try again reads them again');
  assert.match(broken.host.textContent!, /Bitbucket/);
  await broken.unmount();
  kinds = async () => [BITBUCKET];
  accounts = [
    {
      provider: 'bitbucket',
      key: 'bitbucket.org',
      user: null,
      name: null,
      last4: 'abcd',
    },
  ];
  drop = () => Promise.reject(new Error('gone'));
  const v = await mounted();
  await disconnect('Bitbucket');
  assert.deepEqual(toasts.at(-1), ["Couldn't disconnect bitbucket.org: gone", 'error']);
  drop = async () => ({ ok: true });
  list = () => Promise.reject(new Error('lost'));
  await disconnect('Bitbucket');
  assert.deepEqual(toasts.at(-1), ["Couldn't read the code-host connections: lost", 'error']);
  await v.unmount();
  list = async () => accounts;
  for (const settle of ['resolve', 'reject'] as const) {
    let done = () => {};
    kinds = () =>
      new Promise((resolve, reject) => (done = () => (settle === 'resolve' ? resolve([BITBUCKET]) : reject(new Error('late')))));
    const said = toasts.length;
    const early = await render(createElement(CodeHostConnections));
    await early.unmount();
    done();
    await flush();
    assert.equal(toasts.length, said);
  }
});
