// A permission picked for the chat's next message, on the phone: it stays the one shown and says that it waits, and the mode that runs until then can be picked back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted } from './support/phone/m3';

const p = (path: string) => `../mobile/src/${path}`;
const { ownedRequest } = await import(p('remote/client'));
const { loadChatControls } = await import(p('remote/controls'));
const { withPermission } = await import(p('remote/pickPatches'));
const { permissionLine, permissionWord } = await import(p('presentation/permissionWords'));
const { useChatHeader } = await import(p('components/ChatHeader'));
const { ChatModelSheets } = await import(p('components/ChatModelSheet'));
const { permissionShown } = await import(p('components/ChatPills'));
const { useKnownChat } = await import(p('remote/useKnownChat'));
const { forgetKnown, known } = await import(p('remote/lastKnown'));

const ROWS = [
  { id: 'read-only', label: 'Read-only', detail: 'Never edits files' },
  { id: 'default', label: 'Ask for approval', detail: 'Asks before it acts' },
  { id: 'auto-review', label: 'Approve for me', detail: '' },
  { id: 'full-access', label: 'Full access', detail: 'Never asks' },
];

/** The chat's controls as a Mac answers them whose chat runs in `value` with `next` picked, and what the phone then sets. */
async function chat(value: string, next?: string) {
  const set: any[] = [];
  const { runtime } = scripted((method, params) => {
    if (method === 'machine.hello')
      return { capabilities: { methods: ['options.get', 'options.set', 'chat.switch'], permissionCeiling: 'auto-review' } };
    if (method === 'options.set') return set.push(params) && { permitted: true };
    if (method === 'options.get')
      return {
        models: [{ id: 'm', label: 'Opus', efforts: [] }],
        model: 'm',
        effort: null,
        harness: 'Claude Code',
        harnessId: 'claude',
        switching: false,
        permission: { value, rows: ROWS, ...(next && { next }) },
      };
    return { harnesses: [{ id: 'claude', label: 'Claude Code' }] };
  });
  const request = ownedRequest(runtime);
  return { request, controls: await loadChatControls(request, 'claude:1'), set };
}

async function drawn(element: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  await flush();
  return {
    host,
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('the pick is the permission shown, and says that it waits; an older Mac’s answer reads as before', async () => {
  const { controls } = await chat('auto-review', 'read-only');
  assert.equal(controls.options.permission, 'read-only');
  assert.deepEqual(controls.options.permissionRuns, { id: 'auto-review', label: 'Approve for me' });
  assert.equal(permissionShown(controls)!.label, 'Read-only · next');
  // the usual one has no pill, but the chat does not run in it yet
  assert.equal(permissionShown((await chat('read-only', 'default')).controls)!.label, 'Ask for approval · next');
  const settled = (await chat('auto-review')).controls;
  assert.equal('permissionRuns' in settled.options, false);
  assert.deepEqual(permissionShown(settled), { id: 'auto-review', label: 'Approve for me' });
  assert.equal(permissionShown((await chat('default')).controls), null);
  // a mode the Mac runs without naming it has its id
  assert.deepEqual((await chat('odd', 'read-only')).controls.options.permissionRuns, { id: 'odd', label: 'odd' });
  assert.equal(permissionWord({ ...controls.options, permissionLabel: null }), null);
  // the reason a row can't be picked comes before anything else
  assert.equal(permissionLine(controls.options, { id: 'read-only', label: 'Read-only', detail: '', disabled: 'Not now' }), 'Not now');
});

test('Full access stays a warning until it is over, and is none before it starts', async () => {
  const leaving = (await chat('full-access', 'default')).controls;
  assert.deepEqual(permissionShown(leaving), { id: 'full-access', label: 'Ask for approval · next' });
  // picked on the Mac, where only it can be: named, and not offered here
  const coming = (await chat('auto-review', 'full-access')).controls;
  assert.deepEqual([coming.options.permission, coming.options.permissionNow], [null, 'full-access']);
  assert.deepEqual(permissionShown(coming), { id: 'auto-review', label: 'Full access · next' });
});

test('another pick while one waits waits too, unless it is the one that runs; after none the Mac says', async () => {
  const { controls } = await chat('auto-review', 'read-only');
  assert.equal(permissionWord(withPermission('default')(controls).options), 'Ask for approval · next');
  assert.equal(permissionWord(withPermission('auto-review')(controls).options), 'Approve for me');
  assert.equal(permissionWord(withPermission('read-only')((await chat('auto-review')).controls).options), 'Read-only');
});

test('the last visit remembers the permission the chat ran in, with its model, not the pick that waits', async () => {
  const { controls } = await chat('auto-review', 'read-only');
  forgetKnown();
  const Known = () => (useKnownChat('m:claude:1', null, controls, null), null);
  const page = await drawn(createElement(Known));
  assert.deepEqual(known('m:claude:1')!.pill, { model: 'Opus', permission: 'Approve for me', permissionId: 'auto-review' });
  await page.done();
  forgetKnown();
});

function Page(props: any) {
  const header = useChatHeader(props);
  return createElement('div', null, header.bar, header.sheets);
}

test('the header’s sheet: the check and "From the next turn" on the pick, and a tap on the mode that runs takes it back', async () => {
  const c = await chat('auto-review', 'read-only');
  const props = { request: c.request, chatId: 'claude:1', title: 'Fix', back: () => {}, reload: () => {}, controls: c.controls };
  const page = await drawn(createElement(Page, props));
  await click('Chat menu');
  await click('Permissions, Read-only · next');
  assert.match(page.host.textContent!, /Read-onlyFrom the next turn.*Asks before it acts.*Approve for meRuns until then/);
  assert.ok(page.host.querySelector('[aria-label="Read-only, From the next turn"]'), 'VoiceOver says when it starts');
  await click('Approve for me, Runs until then');
  await flush();
  assert.deepEqual(c.set, [{ chatId: 'claude:1', value: 'auto-review' }]);
  await page.done();

  const mac = await chat('auto-review', 'full-access');
  const other = await drawn(createElement(Page, { ...props, request: mac.request, controls: mac.controls }));
  await click('Chat menu');
  await click('Permissions, Full access · next');
  assert.match(other.host.textContent!, /Next: Full access, which only your Mac can set\./);
  assert.doesNotMatch(other.host.textContent!, /Approve for me runs until then/, 'its row says so');
  await other.done();

  const full = await chat('full-access', 'default');
  const last = await drawn(createElement(Page, { ...props, request: full.request, controls: full.controls }));
  await click('Chat menu');
  await click('Permissions, Ask for approval · next');
  assert.match(last.host.textContent!, /Full access runs until then\./, 'a mode with no row here is named under them');
  await last.done();
});

test('the model sheet names the pick the same way, and one only the Mac can set not at all', async () => {
  const sheet = async (...at: [string, string?]) => {
    const { request, controls } = await chat(...at);
    const props = { request, chatId: 'claude:1', controls, reload: () => {}, failed: assert.fail, sheet: 'model', setSheet: () => {} };
    return drawn(createElement(ChatModelSheets, props));
  };
  const waiting = await sheet('auto-review', 'read-only');
  await click('Permissions, Read-only · next');
  assert.match(waiting.host.textContent!, /Read-onlyFrom the next turn.*Approve for meRuns until then/);
  await waiting.done();
  // a mode with no row here is named under the rows, as in the header's own sheet
  const full = await sheet('full-access');
  assert.match(full.host.textContent!, /PermissionsChoose/);
  await click('Permissions, Choose');
  assert.match(full.host.textContent!, /Approve for meNow: Full access, which only your Mac can set\./);
  await full.done();
  const leaving = await sheet('full-access', 'default');
  await click('Permissions, Ask for approval · next');
  assert.match(leaving.host.textContent!, /Approve for meFull access runs until then\./);
  await leaving.done();
});
