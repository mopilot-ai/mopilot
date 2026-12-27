// "Copy file" on a Mac, which has a clipboard format of its own: AppleScript, reading as Finder does, names the file that was copied.
// e2e-covers: electron/platform/fileClipboard.cjs
import { test } from './fixtures/app';
import { copyFileJourney } from './fixtures/copyFile';
import { SYSTEM_THEME } from './fixtures/shoot';

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

test('a file copied in the tree is the file Finder would paste', async ({ page, harness }) => {
  test.skip(process.platform !== 'darwin', 'copy-file.spec.ts covers the other systems');
  test.setTimeout(120_000);
  await copyFileJourney(page, harness);
});
