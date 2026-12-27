// What the fake Codex (fake-codex.mjs) keeps on disk: its threads, which a fake started again after a quit or a crash picks up, as the real app-server's rollouts do.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRollouts } from './fake-codex-down.mjs';

/**
 * One saved state for each CODEX_HOME: MoMo's second app-server has a home of its own.
 * @param {{ log: string | undefined, codexHome: string, threads: Map<string, any> }} o
 */
export function createFakeState({ log, codexHome, threads }) {
  const file = log ? `${log}.${createHash('sha1').update(codexHome).digest('hex').slice(0, 8)}.state.json` : null;
  const writeRollouts = createRollouts({ codexHome });
  /** The answer of a held turn: Codex stores an item once it is whole, so an app that goes away meanwhile leaves none of it. */
  const unwritten = new Set();
  const stored = ({ thread, turns, archived, title, goal }) => ({
    thread,
    turns: turns.map((t) => ({ ...t, items: t.items.filter((i) => !unwritten.has(i)) })),
    archived,
    title,
    goal,
  });
  function saveState() {
    writeRollouts(threads);
    if (!file) return;
    try {
      // write then rename: the app kills this process at quit, and a cut-off write would leave an empty file
      fs.writeFileSync(`${file}.tmp`, JSON.stringify([...threads.values()].map(stored)));
      fs.renameSync(`${file}.tmp`, file);
    } catch {
      /* state is best effort; the next save retries */
    }
  }
  /** The threads the fake before this one had, with any unfinished turn interrupted; false when there are none. */
  function loadState() {
    let saved = null;
    try {
      saved = file && JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      /* no saved state yet: start empty */
    }
    if (!Array.isArray(saved)) return false;
    for (const rec of saved) {
      for (const t of rec.turns) if (t.status === 'inProgress') t.status = 'interrupted';
      rec.thread.status = { type: 'idle' };
      threads.set(rec.thread.id, rec);
    }
    return true;
  }
  return { saveState, loadState, unwritten };
}
