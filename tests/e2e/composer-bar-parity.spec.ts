// The composer bar under the message box is one UI for every harness: model chip, permissions menu, usage ring and send/stop, captured per harness.
// e2e-covers: src/components/composer/ContextRing.tsx src/components/harnessPicker/ModePicker.tsx
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';

test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');

const LONG = 'Provider/A very long custom model name with additional release information';
const acpConfig = (current: string) => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: current,
    options: [
      { value: 'provider/short', name: 'Provider/Short Model' },
      { value: 'provider/long', name: LONG },
    ],
  },
];

const MODES = {
  opencode: {
    currentModeId: 'mopilot-ask',
    availableModes: ['build', 'mopilot-ask', 'mopilot-full', 'plan'].map((id) => ({ id, name: id })),
  },
  antigravity: {
    currentModeId: 'default',
    availableModes: ['default', 'accept-edits', 'auto', 'plan'].map((id) => ({ id, name: id })),
  },
};

const CASES = [
  { id: 'claude', harnesses: 'claude' as const, acp: {} },
  { id: 'codex', harnesses: 'codex' as const, acp: {} },
  {
    id: 'acp:opencode',
    harnesses: 'none' as const,
    acp: { opencode: { usage: true, modes: MODES.opencode, configOptions: acpConfig('provider/long') } },
  },
  {
    id: 'acp:antigravity',
    harnesses: 'none' as const,
    acp: { antigravity: { usage: true, modes: MODES.antigravity, configOptions: acpConfig('provider/short') } },
  },
  { id: 'acp:kimi', harnesses: 'none' as const, acp: { kimi: { usage: true } } },
];

/** What the bar shows, as text and boxes, so harnesses compare without reading pixels. */
async function bar(page: Page) {
  return page.locator('.composer-footer').evaluate((footer) => {
    const out: Record<string, unknown>[] = [];
    for (const el of footer.querySelectorAll('.composer-left > *, .composer-right > *')) {
      const r = el.getBoundingClientRect();
      out.push({
        cls: el.className.toString(),
        label: el.getAttribute('aria-label'),
        text: (el as HTMLElement).innerText,
        h: Math.round(r.height),
        w: Math.round(r.width),
        disabled: (el as HTMLButtonElement).disabled ?? null,
        svgs: el.querySelectorAll('svg').length,
      });
    }
    return out;
  });
}

for (const c of CASES) {
  test.describe(c.id, () => {
    test.use({ harnesses: c.harnesses, acp: c.acp, seed: { uiState: { prefs: { defaultHarness: c.id } } } });
    test(`composer bar: ${c.id}`, async ({ page }) => {
      test.setTimeout(120_000);
      const name = c.id.replace(':', '-');
      const report: Record<string, unknown> = {};
      const wrap = page.locator('.composer-wrap').first();
      const step = async (label: string, fn: () => Promise<void>) => {
        try {
          await fn();
        } catch (error) {
          report[`${label}:error`] = String(error).slice(0, 400);
        }
      };
      const shotBar = async (label: string) => {
        report[label] = await bar(page);
        await wrap.screenshot({ path: test.info().outputPath(`${name}-${label}.png`) });
      };
      await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(4_000);
      await step('new', () => shotBar('new'));
      await step('perm-menu', async () => {
        await page.locator('.composer-left .perm-btn').first().click();
        const menu = page.locator('.perm-menu');
        await expect(menu).toBeVisible();
        report['perm-menu'] = await menu.evaluate((m) => ({
          head: (m.querySelector('.perm-menu-head') as HTMLElement | null)?.innerText,
          rows: [...m.querySelectorAll('.perm-item')].map((r) => ({
            text: (r as HTMLElement).innerText,
            checked: r.getAttribute('aria-checked'),
          })),
          width: Math.round(m.getBoundingClientRect().width),
        }));
        await page.screenshot({ path: test.info().outputPath(`${name}-perm-menu.png`) });
        await page.keyboard.press('Escape');
      });
      await step('ring-new', async () => {
        const ring = page.locator('.context-ring');
        report['ring-new'] = (await ring.count()) ? await ring.getAttribute('aria-label') : 'absent';
        if (await ring.count()) {
          await ring.click();
          await page.waitForTimeout(500);
          report['ring-new-panel'] = await page.locator('.ctx-popover').innerText();
          await page.screenshot({ path: test.info().outputPath(`${name}-ring-new.png`) });
          await page.keyboard.press('Escape');
        }
      });
      await step('model-menu', async () => {
        await page.getByRole('button', { name: 'Select model' }).first().click();
        await page.waitForTimeout(500);
        await page.screenshot({ path: test.info().outputPath(`${name}-model-menu.png`) });
        await page.keyboard.press('Escape');
      });
      await step('typed', async () => {
        await page.getByRole('textbox', { name: 'Message', exact: true }).fill('SLOW hello');
        await shotBar('typed');
      });
      await step('running', async () => {
        await page.getByRole('button', { name: 'Send', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible({ timeout: 30_000 });
        await page.waitForTimeout(1_000);
        await shotBar('running');
      });
      await step('after', async () => {
        await page.keyboard.press('Escape');
        await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0, { timeout: 30_000 });
        await page.waitForTimeout(1_500);
        await shotBar('after');
        const ring = page.locator('.context-ring');
        report['ring-after'] = (await ring.count()) ? await ring.getAttribute('aria-label') : 'absent';
        if (await ring.count()) {
          await ring.click();
          await page.waitForTimeout(800);
          report['ring-after-panel'] = await page.locator('.ctx-popover').innerText();
          await page.screenshot({ path: test.info().outputPath(`${name}-ring-after.png`) });
          await page.keyboard.press('Escape');
        }
      });
      await step('full-access', async () => {
        await page.locator('.composer-left .perm-btn').first().click();
        await page.locator('.perm-item', { hasText: 'Full access' }).first().click();
        await page.waitForTimeout(500);
        await shotBar('full-access');
      });
      await step('read-only', async () => {
        await page.locator('.composer-left .perm-btn').first().click();
        await page.locator('.perm-item', { hasText: 'Read-only' }).first().click();
        await page.waitForTimeout(500);
        await shotBar('read-only');
      });
      await step('narrow', async () => {
        await wrap.evaluate((el) => {
          (el as HTMLElement).style.width = '420px';
        });
        await shotBar('narrow');
      });
      test.info().attach('report', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
      const fs = await import('node:fs');
      fs.writeFileSync(test.info().outputPath(`${name}-report.json`), JSON.stringify(report, null, 2));
    });
  });
}
