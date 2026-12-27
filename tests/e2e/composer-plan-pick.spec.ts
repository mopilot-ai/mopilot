// The Plan switch and the mode picker say the same thing on an agent whose plan mode the picker calls Read-only: opencode
// (a `mode` config option) and Antigravity (session modes).
// e2e-covers: src/components/composer/ComposerModeChips.tsx electron/harness/acp/ipc.cjs electron/session/planTurn.cjs
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/app';

const AGENTS = [
  {
    id: 'opencode',
    fake: {
      configOptions: [
        {
          id: 'mode',
          name: 'Mode',
          category: 'mode',
          type: 'select',
          currentValue: 'mopilot-ask',
          options: ['build', 'mopilot-ask', 'mopilot-full', 'plan'].map((value) => ({ value, name: value })),
        },
      ],
    },
    set: 'session/set_config_option',
    value: (params: any) => (params.configId === 'mode' ? params.value : undefined),
  },
  {
    id: 'antigravity',
    fake: {
      modes: { currentModeId: 'default', availableModes: ['default', 'accept-edits', 'auto', 'plan'].map((id) => ({ id, name: id })) },
    },
    set: 'session/set_mode',
    value: (params: any) => params.modeId,
  },
];

const box = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const send = async (page: Page, text: string) => {
  await box(page).fill(text);
  await box(page).press('Enter');
  await expect(page.getByRole('main').getByText(`fake-acp: ${text}`)).toBeVisible();
};

for (const agent of AGENTS) {
  test.describe(agent.id, () => {
    test.use({
      harnesses: 'none',
      acp: { [agent.id]: agent.fake },
      seed: { uiState: { prefs: { defaultHarness: `acp:${agent.id}` } } },
    });

    test('Plan says it is on beside a Read-only picker, off leaves the mode at once, and picking Read-only turns it on', async ({
      page,
      harness,
    }) => {
      const told = () =>
        harness
          .acpLog(agent.id)
          .filter((e) => e.kind === 'in' && e.msg?.method === agent.set)
          .map((e) => agent.value(e.msg.params))
          .filter(Boolean);
      await expect(box(page)).toBeVisible();
      await page.getByRole('button', { name: 'Add files and more' }).click();
      await page.locator('.add-panel-item', { hasText: 'Plan mode' }).click();
      await send(page, 'first');
      const chip = page.locator('.plan-chip');
      const picker = page.getByRole('button', { name: 'Change permissions' });
      // the picker calls the agent's plan mode Read-only, so the chip is what says Plan
      await expect(picker).toHaveText('Read-only');
      await expect(chip).toBeVisible();
      await chip.click();
      await expect(chip).toHaveCount(0);
      // the agent leaves its plan mode now, so the picker says what the next message runs with
      await expect(picker).not.toHaveText('Read-only');
      expect(told().at(-1)).not.toBe('plan');
      await picker.click();
      await page.locator('.perm-item', { hasText: 'Read-only' }).click();
      await expect(chip).toBeVisible();
      await send(page, 'second');
      expect(told().at(-1)).toBe('plan');
    });
  });
}
