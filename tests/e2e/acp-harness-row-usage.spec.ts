// A basic harness's row in the harness list says only what its plan has left, as Codex's and Claude Code's do; its model
// is checked in its flyout, and the row names the model only when no usage is read (a long name wrapped the row).
// e2e-covers: src/components/harnessPicker/BasicHarnessRows.tsx
import { test, expect } from './fixtures/app';
import { openHarnessList } from './fixtures/harnessPicker';

// needs a Mac, so the PR check runs it on its macOS runner (scripts/e2e-select.mjs MAC_ONLY_SPEC)
test.skip(process.platform !== 'darwin', 'a basic harness is admitted only with sage-mcp, which builds only on macOS');

const HOUR = 3_600_000;
const museUsage = JSON.stringify({
  schemaVersion: 1,
  allowance: {
    tier: 'Muse Pro',
    window: { usedPercent: 42, resetsAtMs: Date.now() + 2 * HOUR },
    weekly: { usedPercent: 18, resetsAtMs: Date.now() + 72 * HOUR },
  },
});
const model = (current: string, name: string) => [
  { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: current, options: [{ value: current, name }] },
];

test.use({
  harnesses: 'codex',
  acp: {
    muse: {
      loadSession: true,
      resume: true,
      configOptions: model('muse/long', 'DeepSeek V4.1 Flash 1017'),
      cli: { '--help': 'Usage: muse\n\nCommands:\n  usage  Show plan usage\n', 'usage --json': museUsage },
    },
    // no Go plan to meter: no figure, so its row names the model it starts on
    opencode: { configOptions: model('provider/haiku', 'Claude Haiku 5.5') },
  },
});

test('a basic harness row shows only what is left, and the model only when no usage is read', async ({ page }, info) => {
  await page.setViewportSize({ width: 1024, height: 682 });
  await openHarnessList(page);
  const line = (id: string) => page.locator(`.hp-harnesses .hp-row [data-account="acp:${id}"]`);
  await expect(line('muse')).toHaveText('58% left (5h)', { timeout: 30_000 });
  await expect(line('opencode')).toHaveText(/Claude Haiku 5\.5/);
  await expect(line('opencode')).not.toContainText('left');
  const file = info.outputPath('harness-rows.png');
  await page.screenshot({ path: file, animations: 'disabled' });
  await info.attach('harness-rows', { path: file, contentType: 'image/png' });
});
