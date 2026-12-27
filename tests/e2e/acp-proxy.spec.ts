// An ACP agent's process starts with loopback kept off any proxy (flag acp.proxy, on): the user's exported proxy is left as set and 127.0.0.1, localhost and ::1 go into NO_PROXY, so the app's own tool server is never sent through it. The chat answers as usual.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';
import { SYSTEM_THEME, shootBoth } from './fixtures/shoot';

const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

test.use({
  harnesses: 'codex',
  acp: { opencode: {} },
  env: { HTTP_PROXY: 'http://proxy.example.test:8080' },
  seed: { uiState: { prefs: SYSTEM_THEME.prefs } },
});

test('an ACP chat starts with loopback off the exported proxy and answers', async ({ harness }) => {
  const page = harness.page;
  await page.getByRole('button', { name: 'New chat' }).first().click();
  const picker = page.getByRole('button', { name: 'Select model' });
  await expect(picker).toBeVisible();
  if (!/opencode/i.test((await picker.textContent()) ?? '')) {
    await picker.click();
    await page.getByRole('button', { name: 'Select harness and model' }).click();
    await page.locator('.hp-harnesses .hp-row', { hasText: 'opencode' }).click();
  }
  await composer(page).fill('through the proxy');
  await expect(composer(page)).toHaveText('through the proxy');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-acp: through the proxy', { exact: true })).toBeVisible({ timeout: 30_000 });
  await shootBoth(page, harness.app, 'acp-proxy-chat');

  // the chat's own process (not an admission check's) holds the loopback entries and the user's proxy untouched
  const started = harness.acpLog('opencode').filter((l) => l.kind === 'argv' && l.env?.NO_PROXY);
  expect(started.length).toBeGreaterThan(0);
  for (const l of started) {
    expect(l.env.NO_PROXY.split(',')).toEqual(expect.arrayContaining(['127.0.0.1', 'localhost', '::1']));
    expect(l.env.HTTP_PROXY).toBe('http://proxy.example.test:8080');
  }
});
