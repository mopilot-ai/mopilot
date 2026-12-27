// Settings → Connectors → Apps → Jira (src/components/pages/settings/JiraConnection.tsx, ConnectDialog.tsx): one short row; Connect opens the dialog, which asks for the email only for an atlassian.net site and keeps what was typed when Jira refuses; Disconnect asks first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement } from 'react';
import { render, click, flush } from './support/shell-chrome-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { stubStore } from './support/stubs.ts';
import { alert, button, dialog, disconnect, enter, escape, field, fill, inDialog, link, question } from './support/connect-dialog.ts';

const toasts: unknown[][] = [];
const calls: unknown[][] = [];
const off = {
  connected: false,
  site: null as string | null,
  name: null as string | null,
};
let status = off;
let connect: () => any = async () => ({ ok: true, name: 'Ada' });
let readStatus: () => Promise<typeof status> = async () => status;
let disconnectImpl: () => Promise<unknown> = async () => ((status = off), { ok: true });
stubStore({ toast: (...a: unknown[]) => toasts.push(a) });
installNativeStub({
  jira: {
    status: () => readStatus(),
    connect: async (site: string, email: string, token: string) => {
      calls.push(['connect', site, email, token]);
      const r = await connect();
      if (r.ok) status = { connected: true, site, name: r.name || null };
      return r;
    },
    disconnect: () => (calls.push(['disconnect']), disconnectImpl()),
  },
});
await import('../src/lib/native/jira.ts');
const { JiraConnection } = await import('../src/components/pages/settings/JiraConnection.tsx');

async function open() {
  const v = await render(createElement(JiraConnection));
  await flush();
  await click(button('Connect Jira'));
  return v;
}

test('a Cloud site asks for the email, connects what was typed, and the row then says who and where', async () => {
  const v = await render(createElement(JiraConnection));
  await flush();
  assert.equal(v.host.textContent, 'JiraRead, comment on and move issues.Connect');
  assert.equal(v.host.querySelector('input'), null, 'no field in the row');
  await click(button('Connect Jira'));
  assert.match(dialog()!.textContent!, /Connect Jira/);
  assert.equal(document.activeElement, field('Site'));
  assert.match(dialog()!.textContent!, /Account email \(optional\)/);
  assert.equal(field('Token').type, 'password');
  assert.equal(link(), 'https://id.atlassian.com/manage-profile/security/api-tokens');
  assert.equal(inDialog('Connect').disabled, true);
  await fill({ Site: ' https://acme.atlassian.net ', Token: ' tok-1234 ' });
  assert.equal(inDialog('Connect').disabled, true, 'a Cloud site needs the email');
  assert.doesNotMatch(dialog()!.textContent!, /optional/);
  assert.equal(link(), 'https://id.atlassian.com/manage-profile/security/api-tokens');
  await fill({ 'Account email': ' ada@acme.com ' });
  await click(inDialog('Connect'));
  await flush();
  assert.deepEqual(calls, [['connect', 'https://acme.atlassian.net', 'ada@acme.com', 'tok-1234']]);
  assert.deepEqual(toasts.at(-1), ['Connected to Jira as Ada', 'success']);
  assert.equal(dialog(), null);
  assert.equal(v.host.textContent, 'JiraAda · acme.atlassian.netDisconnect');
  await disconnect('Jira', 'Cancel');
  assert.equal(question(), null);
  assert.deepEqual(
    calls.filter((c) => c[0] === 'disconnect'),
    [],
  );
  await click(button('Disconnect Jira'));
  assert.match(question()!.textContent!, /Disconnect Jira\?To connect it again, you enter its token again\./);
  assert.equal(document.activeElement?.textContent, 'Cancel', 'the question takes the keyboard');
  assert.ok(question()!.contains(document.activeElement));
  await escape();
  assert.equal(question(), null);
  assert.equal(document.activeElement, button('Disconnect Jira'));
  await disconnect('Jira', 'Cancel');
  assert.equal(document.activeElement, button('Disconnect Jira'));
  await disconnect('Jira');
  assert.ok(button('Connect Jira'));
  await v.unmount();
});

test('a Server site takes the token alone, points at its own token page, and Enter connects', async () => {
  status = off;
  calls.length = 0;
  connect = async () => ({ ok: true, name: '' });
  const v = await open();
  await enter(field('Site'));
  assert.equal(calls.length, 0, 'Enter with nothing typed connects nothing');
  await fill({ Site: 'jira.corp/', Token: 'pat' });
  assert.equal(
    link(),
    'https://jira.corp/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens',
  );
  await fill({ Site: 'https://jira.corp' });
  assert.match(link()!, /^https:\/\/jira\.corp\/secure\//);
  const pats = '/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens';
  // a pasted page address makes the same link as the site main keeps
  await fill({ Site: 'https://corp.example/jira/secure/Dashboard.jspa?x=1#y' });
  assert.equal(link(), `https://corp.example/jira${pats}`);
  for (const bad of ['http://jira.corp', 'jira corp']) {
    await fill({ Site: bad });
    assert.equal(link(), null, bad);
  }
  // an account email means Cloud on a domain of its own, whose tokens are made at Atlassian
  await fill({ Site: 'https://jira.corp', 'Account email': 'ada@acme.com' });
  assert.equal(link(), 'https://id.atlassian.com/manage-profile/security/api-tokens');
  await fill({ 'Account email': '' });
  await fill({ Site: 'https://jira.corp' });
  await enter(field('Token'));
  assert.deepEqual(calls, [['connect', 'https://jira.corp', '', 'pat']]);
  assert.deepEqual(toasts.at(-1), ['Connected to Jira', 'success']);
  assert.equal(v.host.textContent, 'Jirajira.corpDisconnect');
  await v.unmount();
});

test('it waits while main checks, shows a refusal or a failure with the fields kept, and Escape closes it', async () => {
  status = off;
  calls.length = 0;
  let answer = (_: unknown) => {};
  connect = () => new Promise((resolve) => (answer = resolve));
  const v = await open();
  await fill({ Site: 'https://jira.corp', Token: 'pat' });
  await click(inDialog('Connect'));
  assert.equal(inDialog('Connecting…').disabled, true, 'it says it is working');
  assert.equal(inDialog('Cancel').disabled, true);
  await enter(field('Token'));
  await escape();
  assert.ok(dialog(), 'it stays while main checks');
  assert.equal(calls.length, 1);
  answer({ ok: false, error: 'Jira refused the token.' });
  await flush();
  assert.equal(alert(), 'Jira refused the token.');
  assert.equal(field('Token').value, 'pat');
  connect = () => Promise.reject(new Error('down'));
  await click(inDialog('Connect'));
  await flush();
  assert.equal(alert(), 'Couldn’t connect Jira: down');
  await escape();
  assert.equal(dialog(), null);
  assert.equal(document.activeElement, button('Connect Jira'), 'Escape gives the keyboard back to the row');
  await click(button('Connect Jira'));
  await click(inDialog('Cancel'));
  assert.equal(dialog(), null);
  assert.equal(document.activeElement, button('Connect Jira'));
  await v.unmount();
});

test('a status that can’t be read, at first or after a change, and a failed disconnect each say so', async () => {
  readStatus = () => Promise.reject(new Error('main is down'));
  const broken = await render(createElement(JiraConnection));
  await flush();
  assert.equal(broken.host.querySelector('[role=alert]')?.textContent, 'Couldn’t read this connection: main is down');
  assert.equal(broken.host.querySelector('.settings-row-title')?.textContent, 'Jira');
  readStatus = async () => status;
  await click(button('Try again: Jira'));
  await flush();
  assert.ok(button('Connect Jira'), 'Try again reads it again');
  await broken.unmount();
  status = { connected: true, site: 'https://acme.atlassian.net', name: null };
  readStatus = async () => status;
  const v = await render(createElement(JiraConnection));
  await flush();
  disconnectImpl = () => Promise.reject(new Error('gone'));
  await disconnect('Jira');
  assert.deepEqual(toasts.at(-1), ["Couldn't disconnect Jira: gone", 'error']);
  disconnectImpl = async () => ({ ok: true });
  readStatus = () => Promise.reject(new Error('lost'));
  await disconnect('Jira');
  assert.deepEqual(toasts.at(-1), ["Couldn't read the Jira connection: lost", 'error']);
  await v.unmount();
  // closed before main answers: nothing is set or said
  for (const settle of ['resolve', 'reject'] as const) {
    let done = () => {};
    readStatus = () =>
      new Promise((resolve, reject) => (done = () => (settle === 'resolve' ? resolve(status) : reject(new Error('late')))));
    const said = toasts.length;
    const early = await render(createElement(JiraConnection));
    await early.unmount();
    done();
    await flush();
    assert.equal(toasts.length, said);
  }
});
