// A harness that takes MoPilot's tools only over http (Copilot CLI) is admitted in the real app, on Linux too: the tool
// server there names the connecting process from /proc, not with lsof.
// e2e-covers: electron/capabilities/httpMcp.cjs electron/capabilities/mcp/peerLinux.cjs
import { test, expect } from './fixtures/app';
import { openSettingsSection, settingsEntry } from './fixtures/settings';

test.use({ harnesses: 'codex', acp: { copilot: { httpMcp: true, rejectStdio: true } } });

test('an agent that takes only http tool servers is ready to use', async ({ page }, info) => {
  await expect(page.getByRole('heading', { name: 'What should we build?' })).toBeVisible();
  await page.locator('.sidebar-title').first().click();
  await settingsEntry(page).click();
  await openSettingsSection(page, 'other-harnesses');
  await expect
    .poll(async () => page.evaluate(async () => (await window.native.acp.harnesses()).find((h) => h.id === 'copilot')?.state), {
      timeout: 30_000,
    })
    .toBe('admitted');
  await expect(page.locator('.basic-row[data-harness="copilot"]')).toBeVisible();
  const file = info.outputPath('copilot-ready.png');
  await page.screenshot({ path: file, animations: 'disabled' });
  await info.attach('copilot-ready', { path: file, contentType: 'image/png' });
});
