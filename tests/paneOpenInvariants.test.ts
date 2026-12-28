// Side pane guard over the whole renderer: only the chat on screen changes what its side pane shows. Every write that
// opens the pane is listed here with why it may: a user's own action, or a check that the tab belongs to the view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const GUARDS = ['src/'];

const ROOT = join(import.meta.dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'protocol' ? [] : sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

/** `open: true` in a file that handles the side pane (`diffPanel`), however the object is built: it may open the pane. */
const OPENS = /\bopen:\s*true\b/g;

/**
 * The files that open the side pane, how many times, and why each may. A background chat's agent, a page's popup or
 * an async step that finishes after the user moved on must check that its tab is in the view first.
 */
const PANE_OPENERS: Record<string, { count: number; why: string }> = {
  'src/store/panes.ts': {
    count: 7,
    why: 'openPaneTab/openChanges/togglePaneTab are user actions; agent and popup tabs open it only when in the view (agentChatInView, inView), or for a <webview> that needs it (behind)',
  },
  'src/store/actions.ts': { count: 2, why: "focusPane and openSubThread: the user picks a side chat or a sub-agent in this chat's view" },
  'src/session/appShortcuts.ts': { count: 2, why: 'keyboard shortcuts the user presses' },
  'src/store/windowPanes.ts': {
    count: 1,
    why: "show_pane's terminal tab: answerPane acts only for the chat whose side pane this is (on screen, focused in split view)",
  },
  'src/store/chatPanes.ts': { count: 1, why: "parkChatPane writes the source chat's saved pane, not the pane on screen" },
  'src/store/artifactPanes.ts': {
    count: 1,
    why: "openArtifactTab: the user's Open or link, show_pane for the chat on screen, or a publish only when its chat is the focused one (onArtifactPublished)",
  },
  'src/components/panels/BrowserProfileButton.tsx': {
    count: 1,
    why: '"Open this page in" of the toolbar the user pressed: the tab opens beside its page, in the pane on screen',
  },
  'src/store/closedPaneTabs.ts': {
    count: 1,
    why: '"Reopen closed tab": the key or menu the user pressed, and only a tab that belongs in the view (inView)',
  },
  'src/lib/browserDuplicate.ts': {
    count: 1,
    why: "Duplicate fronts its copy only while the view shows it (deps.shows), checked after the history copy's await",
  },
};

test('every write that opens the side pane is listed with why it may, so none opens it for a chat not on screen', () => {
  const found: Record<string, number> = {};
  for (const path of sources(join(ROOT, 'src'))) {
    const text = readFileSync(path, 'utf8');
    const count = text.includes('diffPanel') ? (text.match(OPENS)?.length ?? 0) : 0;
    if (count) found[relative(ROOT, path)] = count;
  }
  assert.deepEqual(
    found,
    Object.fromEntries(Object.entries(PANE_OPENERS).map(([file, { count }]) => [file, count])),
    'a new or moved pane opener: check it against the view (inView) unless the user asked for it, then list it here with why',
  );
  for (const { why } of Object.values(PANE_OPENERS)) assert.ok(why.length > 20);
});

/** Where a chat is drawn: the same views stand in MoMo, Bots and Quick Chat, which have nothing beside the chat. */
const CHAT_VIEWS = ['thread', 'tasks', 'agents', 'markdown', 'composer', 'bots', 'momo', 'mini'].map((d) => `src/components/${d}`);
const BESIDE =
  /\b(?:openPaneTab|openChanges|openFindingsWalk|openAgentPage|openPlanPane|openSessionPane|openAgentBrowserTab|toggleTasksPane|showPanel)\(/g;
/** Files that need no besideChat, each with why. */
const GATED: Record<string, string> = {
  'src/components/thread/HandoffStrip.tsx': 'its button is left out of a view the tab never shows in (agentBrowserTabOpens)',
  'src/components/thread/BlockedStrip.tsx': 'asks hasSidePane itself and opens the site in the browser instead',
  'src/components/tasks/TaskList.tsx': 'stands in the side pane itself, in its Background tasks tab',
};

test('a press in a chat view that answers beside the chat goes through besideChat, so it is never silent where nothing stands there', () => {
  const bare = CHAT_VIEWS.flatMap((dir) => sources(join(ROOT, dir))).flatMap((path) => {
    const text = readFileSync(path, 'utf8');
    const wrapped = (at: number) => /besideChat\([^;]*$/.test(text.slice(Math.max(0, at - 200), at));
    return [...text.matchAll(BESIDE)].filter((m) => !wrapped(m.index)).map((m) => `${relative(ROOT, path)}: ${m[0]}`);
  });
  assert.deepEqual(
    bare.filter((line) => !(line.split(':')[0] in GATED)),
    [],
  );
});
