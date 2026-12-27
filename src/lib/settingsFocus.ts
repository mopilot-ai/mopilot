// Landing on one row of a Settings page (a search hit's setting, a machine a link names): finds the row, scrolls to it and flashes it.

/**
 * The row a search word names: the word, minus a ": detail" ("Follow-up behavior: Queue or Steer", with a full-width colon in Chinese), is its title. A
 * title with a badge after the name ("Models" + "Codex") still counts, after an exact one.
 */
export function matchRow(titles: readonly string[], target: string): number {
  const want = target
    .split(/[:\uff1a]/)[0]
    .trim()
    .toLowerCase();
  if (!want) return -1;
  const low = titles.map((t) => t.trim().toLowerCase());
  const exact = low.indexOf(want);
  return exact >= 0 ? exact : low.findIndex((t) => t.startsWith(want));
}

export interface FocusRow {
  textContent: string | null;
  closest(selector: string): FocusRoot | null;
}
export interface FocusRoot {
  scrollIntoView(options: { block: 'center' }): void;
  classList: { add(name: string): void; remove(name: string): void };
}
interface RowScope {
  querySelectorAll(selector: string): ArrayLike<FocusRow>;
}

export const FOUND_CLASS = 'settings-row-found';
/** Rows draw once their data has loaded: look this many frames, then give up. */
const TRIES = 40;
const FLASH_MS = 1800;

type FocusEnv = {
  frame: (run: () => void) => number;
  cancelFrame: (id: number) => void;
  later: (run: () => void, ms: number) => number;
  cancelLater: (id: number) => void;
};

/** Scrolls the row `find` returns to the middle and marks it for a moment, looking again on each frame while the page is still drawing. Returns a cancel for when the page changes first. */
function focusRow(find: () => FocusRoot | null, env: FocusEnv): () => void {
  let frame = 0;
  let timer = 0;
  let stopped = false;
  let marked: FocusRoot | null = null;
  const look = (left: number) => {
    if (stopped) return;
    const row = find();
    if (!row) {
      if (left > 1) frame = env.frame(() => look(left - 1));
      return;
    }
    row.scrollIntoView({ block: 'center' });
    marked = row;
    row.classList.add(FOUND_CLASS);
    timer = env.later(() => row.classList.remove(FOUND_CLASS), FLASH_MS);
  };
  look(TRIES);
  return () => {
    stopped = true;
    env.cancelFrame(frame);
    env.cancelLater(timer);
    marked?.classList.remove(FOUND_CLASS);
  };
}

/** The row, else the group, titled `target` under `scope`; `group:` asks for the group alone. */
function titled(scope: RowScope, target: string): FocusRoot | null {
  const group = target.startsWith('group:');
  const find = (selector: string, root: string) => {
    const titles = Array.from(scope.querySelectorAll(selector));
    const at = matchRow(
      titles.map((t) => t.textContent ?? ''),
      group ? target.slice('group:'.length) : target,
    );
    return at < 0 ? null : titles[at].closest(root);
  };
  return (group ? null : find('.settings-row-title', '.settings-row')) ?? find('.settings-group-title', '.settings-group');
}

/** The first of `targets` drawn under `scope` (a Settings search hit): a row's title, or a group's. */
export function focusSettingRow(scope: RowScope, targets: string | readonly string[], env: FocusEnv): () => void {
  const wanted = typeof targets === 'string' ? [targets] : targets;
  return focusRow(() => {
    for (const target of wanted) {
      const found = titled(scope, target);
      if (found) return found;
    }
    return null;
  }, env);
}

interface MachineScope {
  querySelectorAll(selector: string): ArrayLike<FocusRoot & { getAttribute(name: string): string | null }>;
}

/** The row of the machine `id` under `scope`; the id is compared, never put in a selector. */
export function focusMachineRow(scope: MachineScope, id: string, env: FocusEnv): () => void {
  return focusRow(
    () => Array.from(scope.querySelectorAll('[data-machine]')).find((r) => r.getAttribute('data-machine') === id) ?? null,
    env,
  );
}

/** The window's own frames and timers. */
export const windowFocusEnv: FocusEnv = {
  frame: (run) => requestAnimationFrame(run),
  cancelFrame: (id) => cancelAnimationFrame(id),
  later: (run, ms) => window.setTimeout(run, ms),
  cancelLater: (id) => window.clearTimeout(id),
};
