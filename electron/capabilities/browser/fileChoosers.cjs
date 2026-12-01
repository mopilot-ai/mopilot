// Who answers a tab's file chooser: the agent while it acts on the tab (CDP intercepts the chooser), the person otherwise (Chrome's own picker opens); and how the agent's own pick shows (#5923).
//
// Intercepting a chooser hides Chrome's picker: the page's request only reaches MoPilot, which an agent answers with
// browser_file_upload. That is right while the agent acts (nobody could answer a native picker it opened), but a
// person clicking "Add media" in a tab MoPilot holds got nothing at all. So interception is on only while an action of
// the agent's runs on the tab (BrowserTabs.run counts them in tab.acting), and for GRACE_MS after the last one ends, since
// a page may open its chooser a moment after the click that asked for it. What a person would have seen in a picker,
// the agent's cursor shows instead: the pointer at the input and the names of the files it attaches (showUpload).
const { noteIgnored } = require('../../ignored.cjs');

const GRACE_MS = 1500;

/**
 * Turns the tab's chooser interception on or off to match who answers now; a no-op while CDP isn't attached, or when it
 * already matches (Tab.attach sets the state of a fresh session).
 * Sent on the tab's own debugger, as its CDP setup is: not an action, so no action guard applies.
 * @param {{ listening: boolean, acting: number, chooserUntil?: number, intercepting?: boolean | null,
 *           backend: { isDestroyed: () => boolean, debugger: { sendCommand: (m: string, p?: object) => Promise<unknown> } } }} tab
 */
async function syncChoosers(tab) {
  if (!tab.listening || tab.backend.isDestroyed()) return;
  const want = tab.acting > 0 || Date.now() < (tab.chooserUntil ?? 0);
  if (tab.intercepting === want) return;
  tab.intercepting = want;
  try {
    await tab.backend.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: want });
  } catch (error) {
    // not known: the next sync sends it again (a page in the middle of loading, a tab going away)
    tab.intercepting = null;
    noteIgnored('switch file-chooser interception on a browser tab', error);
  }
}

/**
 * Runs `fn` through `run` (BrowserTabs' runAction) as an action of the agent's on the tab: counted in tab.acting, with
 * choosers intercepted from before its first input until GRACE_MS after it settles.
 * @template T
 * @param {Parameters<typeof syncChoosers>[0]} tab
 * @param {() => Promise<T>} fn
 * @param {(fn: () => Promise<T>) => Promise<T>} run
 */
function agentAction(tab, fn, run) {
  tab.acting++;
  const action = run(async () => {
    await syncChoosers(tab);
    return fn();
  });
  const done = () => {
    tab.acting--;
    tab.chooserUntil = Date.now() + GRACE_MS;
    const timer = setTimeout(() => void syncChoosers(tab), GRACE_MS + 20);
    timer.unref?.();
  };
  action.then(done, done);
  return action;
}

/**
 * Shows the agent's file pick on the page (agentCursor.cjs): the pointer at the input when it has a box, beside the names
 * of the files it attaches, where a person would have seen the picker. Cosmetic: never fails the upload.
 * @param {{ o: { cursor?: { act: (tab: any, a: any) => Promise<unknown> } | null }, locate: (...a: any[]) => Promise<any> }} host
 *   BrowserTabs: its cursor, and where a ref is
 * @param {unknown} tab
 * @param {string | null} ref the input, when the agent named it
 * @param {string[]} files
 */
async function showUpload(host, tab, ref, files) {
  if (!host.o.cursor || !files.length) return;
  let at = {};
  if (ref)
    try {
      const l = await host.locate(tab, ref, { scroll: false });
      if (l.w > 0 && l.h > 0) at = { x: l.x, y: l.y };
    } catch (error) {
      // a hidden input has no box: the label shows where the pointer is
      noteIgnored('find the file input the agent attaches to', error);
    }
  const names = files.map((f) => String(f).split(/[\\/]/).pop());
  await host.o.cursor.act(tab, { kind: 'upload', ...at, files: names });
}

module.exports = { syncChoosers, agentAction, showUpload, CHOOSER_GRACE_MS: GRACE_MS };
