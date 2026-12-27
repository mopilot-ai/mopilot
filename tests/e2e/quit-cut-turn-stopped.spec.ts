// A message cut off by quitting MoPilot before the agent did anything reads "Stopped" after the restart, once, and the next message works (#6462): Codex and Claude Code (opencode: quit-cut-turn-stopped-opencode.spec.ts).
import fs from 'node:fs';
import path from 'node:path';
import { test } from './fixtures/app';
import { quitCutJourney } from './fixtures/quitCut';
import { SYSTEM_THEME } from './fixtures/shoot';

const CASES = [
  { name: 'Codex', harnesses: 'codex' as const, hold: 'fake-codex.jsonl.hold-next', says: 'fake-codex' },
  { name: 'Claude Code', harnesses: 'claude' as const, hold: 'fake-claude.jsonl.hold-next', says: 'fake-claude' },
];

for (const c of CASES) {
  test.describe(`quit while ${c.name} has done nothing yet`, () => {
    test.use({ harnesses: c.harnesses, seed: { uiState: SYSTEM_THEME } });

    test(`${c.name}: the cut-off message says Stopped once, Retry sends it again, and the next message works`, async ({ harness }) => {
      test.setTimeout(150_000);
      // the turn is held before it says or does anything
      fs.writeFileSync(path.join(harness.dir, c.hold), '');
      await quitCutJourney(harness, {
        message: 'cut off by the quit',
        retried: `${c.says}: cut off by the quit`,
        reply: `${c.says}: after the restart`,
        shot: `quit-cut-${c.harnesses}`,
      });
    });
  });
}
