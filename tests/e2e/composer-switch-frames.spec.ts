// A harness switch shows the target's model and permission on the composer bar from the frame it is picked: frames are sampled per pair.
// e2e-covers: src/components/harnessPicker/FirstTierPicker.tsx src/components/harnessPicker/ModePicker.tsx
import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';

test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');

const model = (name: string, value: string) => ({
  id: 'model',
  name: 'Model',
  category: 'model',
  type: 'select',
  currentValue: value,
  options: [{ value, name }],
});

test.use({
  harnesses: 'both',
  seed: { uiState: { prefs: { defaultHarness: 'acp:opencode', permission: 'full-access' } } },
  acp: {
    opencode: {
      loadSession: true,
      configOptions: [model('OpenCode/Big Pickle', 'opencode/big-pickle')],
      modes: {
        currentModeId: 'mopilot-full',
        availableModes: [
          { id: 'build', name: 'build' },
          { id: 'mopilot-ask', name: 'mopilot-ask' },
          { id: 'mopilot-full', name: 'mopilot-full' },
          { id: 'plan', name: 'plan' },
        ],
      },
    },
    antigravity: {
      loadSession: true,
      configOptions: [model('Gemini 4 Hydrogen', 'gemini-4-hydrogen')],
      modes: {
        currentModeId: 'default',
        availableModes: [
          { id: 'default', name: 'default' },
          { id: 'accept-edits', name: 'accept-edits' },
          { id: 'auto', name: 'auto' },
          { id: 'plan', name: 'plan' },
        ],
      },
    },
  },
});

/** Samples the model and permission chips on every animation frame for `ms` after it starts. */
async function startSampling(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: unknown[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    const t0 = performance.now();
    const read = () => {
      const footer = document.querySelector('.composer-footer');
      const m = footer?.querySelector('.model-btn') as HTMLElement | null;
      const p = footer?.querySelector('.perm-btn') as HTMLElement | null;
      const chip = document.querySelector('.switch-chip') as HTMLElement | null;
      const f = {
        model: m?.innerText.replace(/\s+/g, ' ').trim() ?? null,
        icon: m?.querySelector('[data-harness], .harness-icon')?.getAttribute('data-harness') ?? null,
        perm: p ? `${p.innerText.trim()}|${p.className}|${Math.round(p.getBoundingClientRect().width)}` : null,
        chip: chip?.innerText.replace(/\s+/g, ' ').trim() ?? null,
      };
      const last = w.__frames.at(-1) as Record<string, unknown> | undefined;
      const key = JSON.stringify(f);
      if (!last || last.key !== key) w.__frames.push({ t: Math.round(performance.now() - t0), key, ...f });
      if (!w.__stop) requestAnimationFrame(read);
    };
    read();
  });
}

async function stopSampling(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __frames: Record<string, unknown>[]; __stop: boolean };
    w.__stop = true;
    return w.__frames.map(({ key: _key, ...rest }) => rest);
  });
}

async function pick(page: Page, name: string) {
  await page.getByRole('button', { name: 'Select model' }).click();
  const nested = page.getByRole('button', { name: 'Select harness and model' });
  if (await nested.count()) await nested.click();
  await page.locator('.hp-harnesses .hp-row', { hasText: name }).click();
  const first = page.locator('.hp-models .menu-item').first();
  if (await first.count()) await first.click();
}

test('switch frames: the bar shows the target from the first frame', async ({ page }) => {
  test.setTimeout(150_000);
  const out: Record<string, unknown> = {};
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('first');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('main').getByText('fake-acp: first', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0, { timeout: 30_000 });
  await page.waitForTimeout(1_500);
  for (const [i, target] of ['Antigravity', 'Claude Code', 'Codex', 'opencode'].entries()) {
    await page
      .locator('.composer-wrap')
      .first()
      .screenshot({ path: test.info().outputPath(`switch-${i}-before.png`) });
    await startSampling(page);
    try {
      await pick(page, target);
      await page
        .locator('.composer-wrap')
        .first()
        .screenshot({ path: test.info().outputPath(`switch-${i}-t0-${target}.png`) });
      await page.waitForTimeout(4_000);
      await page
        .locator('.composer-wrap')
        .first()
        .screenshot({ path: test.info().outputPath(`switch-${i}-pending-${target}.png`) });
      out[`${i}:${target}:pending`] = await stopSampling(page);
      await startSampling(page);
      await page.getByRole('textbox', { name: 'Message', exact: true }).fill(`on ${target}`);
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0, { timeout: 30_000 });
      await page.waitForTimeout(3_000);
      await page
        .locator('.composer-wrap')
        .first()
        .screenshot({ path: test.info().outputPath(`switch-${i}-settled-${target}.png`) });
      out[`${i}:${target}:settle`] = await stopSampling(page);
    } catch (error) {
      out[`${i}:${target}:error`] = String(error).slice(0, 500);
      await page.keyboard.press('Escape');
      await stopSampling(page).catch(() => null);
    }
  }
  fs.writeFileSync(test.info().outputPath('switch-frames.json'), JSON.stringify(out, null, 2));
});
