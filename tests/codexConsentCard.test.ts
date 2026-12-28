// The question before MoPilot adds plugins to Codex (src/components/harness/codex/PluginConsent.tsx): what it says, its
// two answers, what stays after a no on the Plugins page, and that only a Codex chat asks. Data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calls,
  toasts,
  changed,
  setConsent,
  fake,
  mount,
  click,
  flush,
  byText,
  h,
  StorePage,
  reachLine,
  ready,
  spec,
} from './support/plugin-store-page.ts';

const { CodexConsentCard } = await import('../src/components/harness/codex/PluginConsent.tsx');

const asking = (o: Record<string, unknown> = {}) => ({
  decision: null,
  plugins: [{ name: 'mopilot' }, { name: 'tidy', displayName: 'Tidy Up' }],
  servers: false,
  file: '~/.codex/config.toml',
  ...o,
});

test('it names the plugins and the file, and each button saves its answer', async () => {
  setConsent(asking());
  fake.setCodexConsent = async () => ({ running: true, error: null });
  const view = await mount(h(CodexConsentCard, {}));
  await flush();
  const card = view.host.querySelector('.codex-consent')!;
  assert.match(card.textContent!, /Add MoPilot plugins to Codex\?/);
  assert.match(card.textContent!, /Adds MoPilot, Tidy Up to ~\/\.codex\/config\.toml, which the Codex app and CLI also read\./);
  assert.doesNotMatch(card.textContent!, /MCP/);
  await click(byText(view.host, 'button', 'Add'));
  await click(byText(view.host, 'button', 'Don’t add'));
  assert.deepEqual(
    calls.filter(([n]) => n === 'setCodexConsent'),
    [
      ['setCodexConsent', 'granted'],
      ['setCodexConsent', 'declined'],
    ],
  );
  assert.deepEqual(toasts, []);
  await view.unmount();
});

test('an answer that cannot be saved says so and can be tried again', async () => {
  setConsent(asking({ servers: true }));
  fake.setCodexConsent = async () => {
    throw new Error('disk full');
  };
  const view = await mount(h(CodexConsentCard, {}));
  await flush();
  assert.match(view.host.textContent!, /Until then, their MCP servers don’t run in Codex\./);
  await click(byText(view.host, 'button', 'Add'));
  await flush();
  assert.equal(toasts.length, 1);
  assert.equal((byText(view.host, 'button', 'Add') as HTMLButtonElement).disabled, false);
  await view.unmount();
});

test('once answered the chat is quiet, and the Plugins page keeps the way back until the plugins are in', async () => {
  setConsent(asking({ decision: 'declined' }));
  const chat = await mount(h(CodexConsentCard, {}));
  const page = await mount(h(StorePage, {}));
  await flush();
  assert.equal(chat.host.querySelector('.codex-consent'), null);
  const card = page.host.querySelector('.codex-consent')!;
  assert.match(card.textContent!, /Plugins are off in Codex/);
  assert.equal([...card.querySelectorAll('button')].map((b) => b.textContent).join(), 'Add');
  // a yes that didn't take (Codex down, or its list failed): the page offers it again, the chat stays quiet
  setConsent(asking({ decision: 'granted' }));
  changed!();
  await flush();
  const behind = page.host.querySelector('.codex-consent')!;
  assert.match(behind.textContent!, /Plugins aren’t in Codex yet/);
  assert.equal([...behind.querySelectorAll('button')].map((b) => b.textContent).join(), 'Retry');
  assert.equal(chat.host.querySelector('.codex-consent'), null);
  setConsent(asking({ decision: 'granted', plugins: [] }));
  changed!();
  await flush();
  assert.equal(page.host.querySelector('.codex-consent'), null);
  await chat.unmount();
  await page.unmount();
});

test('what Codex refused is said beside Retry; a yes while Codex is not running says when the plugins go in', async () => {
  setConsent(asking({ decision: 'granted', servers: true, error: 'Config.toml is locked.' }));
  fake.setCodexConsent = async () => ({ running: false, error: null });
  const page = await mount(h(CodexConsentCard, { onPage: true }));
  await flush();
  assert.equal(page.host.querySelector('.elsewhere-body')!.textContent, 'Couldn’t add MoPilot, Tidy Up. Config.toml is locked.');
  await click(byText(page.host, 'button', 'Retry'));
  await flush();
  assert.match(JSON.stringify(toasts), /Codex isn’t running\. Plugins are added when it starts\./);
  // refused once more: the card reads as before, so the press is answered beside it
  toasts.length = 0;
  fake.setCodexConsent = async () => ({ running: true, error: 'Config.toml is locked.' });
  await click(byText(page.host, 'button', 'Retry'));
  await flush();
  assert.deepEqual(toasts, [['Couldn’t add plugins to Codex. Config.toml is locked.', 'error']]);
  // a no needs nothing of Codex: it has nothing of MoPilot's to give back
  toasts.length = 0;
  fake.setCodexConsent = async () => ({ running: false, error: null });
  setConsent(asking());
  changed!();
  await flush();
  await click(byText(page.host, 'button', 'Don’t add'));
  await flush();
  assert.deepEqual(toasts, []);
  await page.unmount();
});

test('nothing shows with nothing waiting, or when the answer cannot be read', async () => {
  setConsent(asking({ plugins: [] }));
  const none = await mount(h(CodexConsentCard, { onPage: true }));
  await flush();
  assert.equal(none.host.textContent, '');
  await none.unmount();
  setConsent(Promise.reject(new Error('no store')) as never);
  const broken = await mount(h(CodexConsentCard, {}));
  await flush();
  assert.equal(broken.host.textContent, '');
  await broken.unmount();
});

test('before a yes, an install review and a plugin say what Codex does not get', async () => {
  const line = (o: Record<string, unknown>, state: 'waiting' | 'off') =>
    reachLine(spec('p', { skills: [], ...o }) as never, 'codex', { install: { codexId: 'p@mopilot-m', path: '/p', state } }).text;
  assert.equal(line({}, 'waiting'), 'Not added to Codex.');
  assert.equal(line({ skills: [{ name: 's' }] }, 'off'), 'Not added to Codex. The agent can still use its skills.');
  assert.equal(line({ mcpServers: { x: {} } }, 'off'), 'Not added to Codex. Its MCP servers and hooks don’t run there.');

  setConsent(asking({ decision: 'declined' }));
  const page = await mount(h(StorePage, {}));
  await flush();
  fake.preview = async () => ready('notes');
  await click(byText(page.host, 'button', 'Discover'));
  await click(page.host.querySelector('[aria-label="Install Notes"]'));
  await flush();
  assert.match(page.host.querySelector('[role="dialog"]')!.textContent!, /Not added to Codex until you allow it\./);
  await page.unmount();
});
