// Settings → Connectors → Apps → Linear (src/components/pages/settings/LinearConnection.tsx): one short row, the key pasted once in the Connect dialog and sent to main; connected, whose it is and how to use it; Disconnect asks first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement } from 'react';
import { render, click, flush } from './support/shell-chrome-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';
import { alert, button, dialog, disconnect, enter, field, fill, link, opened } from './support/connect-dialog.ts';

const toasts: unknown[][] = [];
const calls: unknown[][] = [];
const off = { connected: false, name: null as string | null };
let status = off;
let connect: () => any = async () => ({ ok: true, name: 'Pat' });
let readStatus: () => Promise<typeof status> = async () => status;
let disconnectImpl: () => Promise<unknown> = async () => ((status = off), { ok: true });
stubStore({ toast: (...a: unknown[]) => toasts.push(a) });
installNativeStub({
  linear: {
    status: () => readStatus(),
    connect: async (key: string) => {
      calls.push(['connect', key]);
      const r = await connect();
      if (r.ok) status = { connected: true, name: r.name };
      return r;
    },
    disconnect: () => (calls.push(['disconnect']), disconnectImpl()),
  },
});
await import('../src/lib/native/linear.ts');
const { LinearConnection } = await import('../src/components/pages/settings/LinearConnection.tsx');

test('a key connects through the dialog; connected says whose it is and how to use it', async () => {
  const v = await render(createElement(LinearConnection));
  await flush();
  assert.equal(v.host.textContent, 'LinearStart a chat from an issue.Connect');
  await click(button('Connect Linear'));
  assert.equal(field('Personal API key').type, 'password');
  assert.equal(document.activeElement, field('Personal API key'));
  assert.equal(link(), 'https://linear.app/settings/account/security');
  await click(dialog()!.querySelector('a.connect-link'));
  assert.deepEqual(opened, ['https://linear.app/settings/account/security']);
  await enter(field('Personal API key'));
  assert.equal(calls.length, 0);
  connect = async () => ({ ok: false, error: 'Linear refused the API key.' });
  await fill({ 'Personal API key': ' lin_api_abcd ' });
  await enter(field('Personal API key'));
  assert.equal(alert(), 'Linear refused the API key.');
  assert.equal(field('Personal API key').value, ' lin_api_abcd ');
  connect = async () => ({ ok: true, name: 'Pat' });
  await enter(field('Personal API key'));
  assert.deepEqual(calls.at(-1), ['connect', 'lin_api_abcd']);
  assert.deepEqual(toasts.at(-1), ['Connected to Linear as Pat', 'success']);
  assert.equal(dialog(), null);
  assert.equal(v.host.textContent, 'LinearPat · Type ENG-12 in a new chat’s branch search.Disconnect');
  await disconnect('Linear');
  assert.ok(button('Connect Linear'));
  await v.unmount();
});

test('a status that can’t be read, at first or after a change, and a failed disconnect each say so', async () => {
  readStatus = () => Promise.reject(new Error('main is down'));
  const broken = await render(createElement(LinearConnection));
  await flush();
  assert.equal(broken.host.querySelector('[role=alert]')?.textContent, 'Couldn’t read this connection: main is down');
  assert.equal(broken.host.querySelector('.settings-row-title')?.textContent, 'Linear');
  readStatus = async () => status;
  await click(button('Try again: Linear'));
  await flush();
  assert.ok(button('Connect Linear'), 'Try again reads it again');
  await broken.unmount();
  status = { connected: true, name: null };
  readStatus = async () => status;
  const v = await render(createElement(LinearConnection));
  await flush();
  assert.equal(v.host.textContent, 'LinearType ENG-12 in a new chat’s branch search.Disconnect');
  disconnectImpl = () => Promise.reject(new Error('gone'));
  await disconnect('Linear');
  assert.deepEqual(toasts.at(-1), ["Couldn't disconnect Linear: gone", 'error']);
  disconnectImpl = async () => ({ ok: true });
  readStatus = () => Promise.reject(new Error('lost'));
  await disconnect('Linear');
  assert.deepEqual(toasts.at(-1), ["Couldn't read the Linear connection: lost", 'error']);
  await v.unmount();
  for (const settle of ['resolve', 'reject'] as const) {
    let done = () => {};
    readStatus = () =>
      new Promise((resolve, reject) => (done = () => (settle === 'resolve' ? resolve(status) : reject(new Error('late')))));
    const said = toasts.length;
    const early = await render(createElement(LinearConnection));
    await early.unmount();
    done();
    await flush();
    assert.equal(toasts.length, said);
  }
});
