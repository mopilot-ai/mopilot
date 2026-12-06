// The rebuilt "Up next" list's wording: a message MoPilot wrote reads as its title, and one message may say what it alone waits for.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';

const rowsPath = '../mobile/src/ui/composer/queuedRows';
const shimPath = '../mobile/src/components/QueuedMessages';
const phone = mockPhoneUi();
const { queuedRows } = await import(rowsPath);
const { QueuedMessages } = await import(shimPath);

after(() => phone.set('classic'));

const mounted: any[] = [];
async function mount(node: any) {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return {
    host,
    render: async (next: any) => {
      await act(async () => root.render(next));
      await flush();
    },
  };
}
const _button = (host: HTMLElement, label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
const tap = async (el: Element | null) => {
  assert.ok(el, 'a control to tap');
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const item = (over: object = {}) => ({
  id: 'send-1',
  pairId: 'p',
  chatId: 'c',
  text: 'hello',
  attachments: [] as string[],
  at: 1,
  status: 'queued',
  error: null,
  ...over,
});

test('a held message MoPilot wrote reads as its title, and editing it keeps the message’s own words', async () => {
  const { reportText } = createRequire(import.meta.url)('../electron/momo/routineReport.cjs');
  const text = reportText('Inbox sweep', true, 'Two replies are due.');
  phone.set('v2');
  const saved: string[] = [];
  const view = await mount(
    createElement(QueuedMessages, {
      items: [item({ text })],
      cancel: () => {},
      retry: () => {},
      edit: (_id: string, next: string) => (saved.push(next), true),
    }),
  );
  assert.match(view.host.textContent!, /“Inbox sweep” finished/);
  assert.doesNotMatch(view.host.textContent!, /not from the user/);
  await tap(view.host.querySelector('button[aria-label^="Edit"]'));
  // the DOM's one-line input drops the line breaks the phone's multiline field keeps
  assert.equal((view.host.querySelector('input') as HTMLInputElement).value, text.replaceAll('\n', ''));
});

test('one message may say what it alone waits for; the rest say the list’s line', () => {
  const rows = queuedRows([item(), item({ id: 'send-2' })], {
    queuedLine: 'Waiting',
    canEdit: false,
    readOnly: false,
    lineOf: (id: string) => (id === 'send-2' ? 'Sign in first' : undefined),
  });
  assert.deepEqual(
    rows.map((r: any) => r.statusLine),
    ['Waiting', 'Sign in first'],
  );
});
