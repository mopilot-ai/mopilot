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
  closest(selector: string): { setAttribute(name: string, value: string): void } | null;
}
interface RowScope {
  querySelectorAll(selector: string): ArrayLike<FocusRow>;
}

export const FOUND_CLASS = 'settings-row-found';
/** Rows draw once their data has loaded: look on every frame for this long, then once more and give up. */
const LOOK_MS = 1000;
const FLASH_MS = 1800;

type FocusEnv = {
  frame: (run: () => void) => number;
  cancelFrame: (id: number) => void;
  later: (run: () => void, ms: number) => number;
  cancelLater: (id: number) => void;
};

const CLOSED_FOLD = 'details:not([open])';
/** A row inside a closed fold (a provider's Advanced) is on the page but not in sight: opens every fold around it. */
function unfold(row: FocusRoot) {
  for (let fold = row.closest(CLOSED_FOLD); fold; fold = row.closest(CLOSED_FOLD)) fold.setAttribute('open', '');
}

/**
 * Scrolls the row `find` returns to the middle and marks it for a moment, looking again on each frame while the page is still drawing;
 * `last` tells it that this look is the last one. Returns a cancel for when the page changes first.
 */
function focusRow(find: (last: boolean) => FocusRoot | null, env: FocusEnv): () => void {
  let frame = 0;
  let timer = 0;
  let last = false;
  let stopped = false;
  let marked: FocusRoot | null = null;
  const look = () => {
    if (stopped) return;
    const row = find(last);
    if (!row) {
      if (!last) frame = env.frame(look);
      return;
    }
    unfold(row);
    row.scrollIntoView({ block: 'center' });
    marked = row;
    row.classList.add(FOUND_CLASS);
    timer = env.later(() => row.classList.remove(FOUND_CLASS), FLASH_MS);
  };
  env.later(() => {
    last = true;
  }, LOOK_MS);
  look();
  return () => {
    stopped = true;
    env.cancelFrame(frame);
    env.cancelLater(timer);
    marked?.classList.remove(FOUND_CLASS);
  };
}

/** What a group's title heads: its own line, so a long group shows from its top; a group without one is shown whole. */
const GROUP_HEAD = '.settings-group-head, .ps-head, .machines-head, .settings-group';

/**
 * The row, else the group's heading, titled `target` under `scope`; `group:` asks for the group alone, and `part:` for the first part of
 * the page that carries the name after it (`data-setting`), for what has no title of its own.
 */
function titled(scope: RowScope, target: string): FocusRoot | null {
  if (target.startsWith('part:')) {
    const named = `[data-setting~="${target.slice('part:'.length)}"]`;
    return scope.querySelectorAll(named)[0]?.closest(named) ?? null;
  }
  const group = target.startsWith('group:');
  const find = (selector: string, root: string) => {
    const titles = Array.from(scope.querySelectorAll(selector));
    const at = matchRow(
      titles.map((t) => t.textContent ?? ''),
      group ? target.slice('group:'.length) : target,
    );
    return at < 0 ? null : titles[at].closest(root);
  };
  return (group ? null : find('.settings-row-title', '.settings-row')) ?? find('.settings-group-title', GROUP_HEAD);
}

/** What a page shows in place of its settings while it has none (its agent is signed out): a hit whose row never comes lands on it. */
const INSTEAD = 'part:instead';

/** The first of `targets` drawn under `scope` (a Settings search hit): a row's title, a group's, or a part's name. */
export function focusSettingRow(scope: RowScope, targets: string | readonly string[], env: FocusEnv): () => void {
  const wanted = typeof targets === 'string' ? [targets] : targets;
  return focusRow((last) => {
    for (const target of last ? [...wanted, INSTEAD] : wanted) {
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
