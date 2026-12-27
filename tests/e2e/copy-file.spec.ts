// "Copy file" in the real app off macOS: a file and a folder from the file tree go on the clipboard themselves, and paste as files.
// e2e-covers: electron/platform/fileClipboard.cjs src/components/ui/FileMenu.tsx src/components/panels/files/FileTree.tsx
import { test } from './fixtures/app';
import { copyFileJourney } from './fixtures/copyFile';
import { SYSTEM_THEME } from './fixtures/shoot';

test.use({ harnesses: 'claude', seed: { uiState: SYSTEM_THEME } });

test('a file copied in the tree pastes as the file; a folder is copied whole; one that is gone is said', async ({ page, harness }) => {
  test.setTimeout(120_000);
  await copyFileJourney(page, harness);
});
