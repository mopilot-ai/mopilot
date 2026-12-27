// The same cut-off message on opencode, an ordinary ACP agent: Stopped once after the restart, and the next message works (#6462).
import { test } from './fixtures/app';
import { quitCutJourney } from './fixtures/quitCut';
import { SYSTEM_THEME } from './fixtures/shoot';

test.use({
  harnesses: 'none',
  seed: { uiState: { prefs: { ...SYSTEM_THEME.prefs, defaultHarness: 'acp:opencode' } } },
  acp: { opencode: { loadSession: true } },
});

test('opencode: the cut-off message says Stopped once, Retry sends it again, and the next message works', async ({ harness }) => {
  test.setTimeout(150_000);
  // no chunk at all, then it waits: the turn has done nothing when the app is killed
  await quitCutJourney(harness, {
    message: 'HOLDREPLY SLOW cut off by the quit',
    retried: null,
    reply: 'fake-acp: after the restart',
    shot: 'quit-cut-opencode',
  });
});
