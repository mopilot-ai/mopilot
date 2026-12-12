// The rebuilt composer hands its mic menu whether it is showing, as the classic one does, so dictation starts when the mic opens.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { mockPhoneUi } from './support/phone/phoneUiMock';

const composerPath = '../mobile/src/ui/composer/Composer';
const phone = mockPhoneUi('v2');
const { Composer } = await import(composerPath);
after(() => phone.set('classic'));

test('the mic menu of the rebuilt composer is told when it opens, and a plain menu is drawn as it is', async () => {
  const opens: boolean[] = [];
  const bare = {
    draft: '',
    setDraft: () => {},
    placeholder: 'Message',
    focusKey: 'k',
    autoFocus: false,
    running: false,
    disabled: true,
    stopDisabled: true,
    send: () => {},
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      createElement(Composer, {
        ...bare,
        menu: (open: boolean) => (opens.push(open), createElement('span', null, open ? 'listening' : 'closed')),
      }),
    ),
  );
  await flush();
  assert.equal(opens.at(-1), false);
  await click('Dictate');
  assert.equal(opens.at(-1), true);
  assert.match(host.textContent!, /listening/);
  await act(async () => root.render(createElement(Composer, { ...bare, menu: createElement('span', null, 'a voice note') })));
  assert.match(host.textContent!, /a voice note/);
  await act(async () => root.unmount());
  host.remove();
});
