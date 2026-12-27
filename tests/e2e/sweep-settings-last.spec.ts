// The settings rows that need a state no runner has: a failed turn's request log, Claude in Chrome's links, the allow dialog, a routed payment source and an admitted ACP agent's models.
// e2e-runner: nightly
import type { Page } from '@playwright/test';
import { test, expect, type Harness } from './fixtures/app';
import { sendMessage } from './fixtures/accountsPage';
import { openSettingsSection, settingsEntry } from './fixtures/settings';
import { sent, stand } from './fixtures/standIpc';

const openSettings = async (page: Page) => {
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
};
const emit = (h: Pick<Harness, 'app'>, channel: string) =>
  h.app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0].webContents.send(c), channel);
/** Main's real capability answer, with Claude in Chrome read from the chats' links and, when asked, a pairing to answer. */
async function chromeStatus(h: Pick<Harness, 'app'>, allowAsked: boolean) {
  await h.app.evaluate(({ ipcMain }, asked) => {
    const real = (ipcMain as any)._invokeHandlers.get('availability:status');
    ipcMain.removeHandler('availability:status');
    ipcMain.handle('availability:status', async (e, ...args) => {
      const answer = await real(e, ...args);
      return {
        ...answer,
        harnesses: answer.harnesses.map((x: any) => ({
          ...x,
          chrome: { state: 'native', label: 'Native (Claude in Chrome)', detail: null, actions: [], linkStatus: true },
        })),
        extension: asked ? { ...answer.extension, reasonCode: 'chrome.allow' } : answer.extension,
      };
    });
  }, allowAsked);
  await emit(h, 'availability:changed');
}

test('Claude in Chrome: Reconnect for a link that is down, and picking one of two browsers', async ({ page, harness }) => {
  await stand(harness, {
    'claude:chromeLinks': [
      { chatId: 'a', link: { connected: true, browser: 'Work Chrome' } },
      { chatId: 'b', link: { connected: false, browser: null } },
    ],
    'claude:chromeBrowsers': [
      { id: 'b1', name: 'Work Chrome', current: true },
      { id: 'b2', name: 'Home Chrome', current: false },
    ],
    'claude:chromeReconnect': [{ error: null, deferred: true }],
    'claude:chromeSelect': [{ error: 'no such browser' }],
  });
  await chromeStatus(harness, false);
  await openSettings(page);
  await openSettingsSection(page, 'browser');
  await expect(page.locator('.settings-page')).toContainText('Disconnected in 1 chat.');
  await page.getByRole('button', { name: 'Reconnect', exact: true }).first().click();
  await expect.poll(() => sent(harness, 'claude:chromeReconnect')).toEqual([[null]]);
  await expect(page.getByText('A chat that is working switches when the turn ends.')).toBeVisible();
  await page.getByLabel('Select browser').first().selectOption('b2');
  await expect.poll(() => sent(harness, 'claude:chromeSelect')).toEqual([['b2']]);
  await expect(page.getByText("Couldn't switch browsers: no such browser")).toBeVisible();
});

test('Allow Chrome to connect: Allow, Not now, and Enter and Escape in the name', async ({ page, harness }) => {
  await stand(harness, { 'availability:chromeAllow': true });
  await chromeStatus(harness, true);
  const dialog = page.getByTestId('chrome-allow-dialog');
  const name = dialog.getByLabel('Name this Chrome');
  const answers = () => sent(harness, 'availability:chromeAllow');
  await expect(name).toBeFocused();
  await name.fill('  ');
  await expect(dialog.getByRole('button', { name: 'Allow' })).toBeDisabled();
  await name.fill('Desk');
  await dialog.getByRole('button', { name: 'Allow' }).click();
  await expect.poll(answers).toEqual([[true, 'Desk']]);
  await expect(dialog.getByRole('button', { name: 'Not now' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await expect.poll(async () => (await answers()).length).toBe(2);
  expect((await answers())[1][0]).toBe(false);
  await expect(dialog.getByRole('button', { name: 'Not now' })).toBeEnabled();
  await name.press('Enter');
  await expect.poll(async () => (await answers()).length).toBe(3);
  expect((await answers())[2]).toEqual([true, 'Desk']);
  await expect(dialog.getByRole('button', { name: 'Not now' })).toBeEnabled();
  await name.press('Escape');
  await expect.poll(async () => (await answers()).length).toBe(4);
  expect((await answers())[3][0]).toBe(false);
});

test('Accounts: Pay with your own provider changes the model config', async ({ page, harness }) => {
  const routed = (configId: string, name: string) => ({
    mode: 'routed',
    set: false,
    hint: '',
    baseUrl: '',
    routed: { available: true, configId, name },
  });
  const config = (id: string, name: string) => ({ id, name, provider: 'openai', model: 'gpt-x', tierModels: {}, fallbacks: [] });
  await stand(harness, {
    'claude:apiKey': routed('c1', 'Work'),
    'claude:setAuthMode': routed('c2', 'Home'),
    'routing:configs': { value: { configs: [config('c1', 'Work'), config('c2', 'Home')], invalid: 0, state: 'ok' } },
  });
  // the window keeps the key setting it read at launch
  await page.reload();
  await openSettings(page);
  await openSettingsSection(page, 'accounts');
  // Pay with sits under Claude Code's Advanced fold
  const fold = page.locator('details.acct-advanced', { has: page.locator('#billing-claude') });
  await fold.locator('summary').click();
  const select = page.locator('#billing-claude').getByRole('button', { name: /Work|Model config/ });
  await select.click();
  await page.locator('.menu .menu-item', { hasText: 'Home' }).click();
  await expect.poll(() => sent(harness, 'claude:setAuthMode')).toEqual([['routed', 'c2']]);
  await expect(page.locator('.settings-page')).toContainText('Home · your own provider');
});

test('Accounts: every control of the model config editor', async ({ page, harness }) => {
  const provider = (id: string, label: string, customBase = false) => ({
    id,
    label,
    wires: ['openai-chat'],
    baseUrl: null,
    hasKey: false,
    customBase,
  });
  await stand(harness, {
    'routing:providers': { value: { providers: [provider('openai', 'OpenAI'), provider('local', 'Local', true)], keys: 'ok' } },
    'routing:configs': { value: { configs: [], invalid: 0, state: 'ok' } },
    'routing:saveConfig': { value: true },
    'routing:setKey': { value: true },
  });
  await emit(harness, 'routing:changed');
  await openSettings(page);
  await openSettingsSection(page, 'accounts');
  const section = page.locator('#providers-models');
  const editor = section.locator('.routing-editor');
  const choose = async (label: string, option: string) => {
    await editor.getByRole('button', { name: new RegExp(label) }).click();
    await page.locator('.menu .menu-item', { hasText: option }).click();
  };
  await section.getByRole('button', { name: 'Add model config' }).click();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toHaveCount(0);
  await section.getByRole('button', { name: 'Add model config' }).click();
  await editor.getByLabel('Name', { exact: true }).fill('Desk');
  await choose('Provider', 'Local');
  await editor.getByLabel('Server URL').fill('http://localhost:11434/v1');
  await editor.getByLabel('Server key (optional)').fill('k-local');
  await editor.getByLabel('Model', { exact: true }).fill('llama');
  for (const tier of ['Opus', 'Sonnet', 'Haiku']) await editor.getByLabel(`${tier} model (optional)`).fill(`${tier}-x`);
  await editor.getByRole('button', { name: 'Add a fallback' }).click();
  await choose('Fallback 1 provider', 'OpenAI');
  await editor.getByLabel('Fallback 1 model').fill('gpt-back');
  await editor.getByRole('button', { name: 'Add a fallback' }).click();
  await expect(editor.getByLabel('Fallback 2 model')).toBeVisible();
  await editor.getByRole('button', { name: 'Remove', exact: true }).last().click();
  await expect(editor.getByLabel('Fallback 2 model')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const saved = JSON.stringify(await sent(harness, 'routing:saveConfig'));
  for (const part of ['Desk', 'local', 'localhost:11434', 'llama', 'Opus-x', 'Sonnet-x', 'Haiku-x', 'gpt-back'])
    expect(saved).toContain(part);
  expect(JSON.stringify(await sent(harness, 'routing:setKey'))).toContain('k-local');
});

test.describe('an admitted ACP agent', () => {
  const model = {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: 'k1',
    options: [
      { value: 'k1', name: 'Kimi One' },
      { value: 'k2', name: 'Kimi Two' },
    ],
  };
  test.use({ harnesses: 'codex', acp: { kimi: { configOptions: [model] } } });

  test('Profile menu: its models and its settings entry', async ({ page }) => {
    const submenu = async () => {
      await page.getByRole('button', { name: 'Open profile menu' }).click();
      await page.getByRole('menuitem', { name: /Kimi/ }).first().hover();
    };
    // admission runs after launch: the menu says so once it is ready
    await openSettings(page);
    await openSettingsSection(page, 'other-harnesses');
    await expect(page.locator('.settings-page')).toContainText('Ready', { timeout: 30_000 });
    await page.locator('.side-row', { hasText: 'Back to app' }).click();
    await submenu();
    await page
      .getByRole('menuitemcheckbox', { name: 'Kimi Two' })
      .or(page.getByRole('menuitem', { name: 'Kimi Two' }))
      .click();
    await page.keyboard.press('Escape');
    await submenu();
    const two = page.locator('.menu .menu-item', { hasText: 'Kimi Two' });
    await expect(two.locator('svg')).not.toHaveCount(0);
    await page.getByRole('menuitem', { name: /Kimi.* settings…/ }).click();
    await expect(page.locator('.settings-title')).toHaveText(/agents/i);
  });
});

test.describe('a failed turn', () => {
  test.use({ harnesses: 'codex' });

  test('its Request log link opens this chat’s lines, and “This chat only” widens them', async ({ page }) => {
    await sendMessage(page, 'OVERLOADED please');
    await page.getByTestId('turn-error-request-log').click({ timeout: 60_000 });
    const only = page.getByRole('checkbox', { name: 'This chat only' });
    await expect(only).toBeChecked();
    await only.click();
    await expect(only).not.toBeChecked();
    await only.click();
    await expect(only).toBeChecked();
  });
});
