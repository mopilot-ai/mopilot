// Opening files, folders and links: the preferred app, the built-in browser pane or the system browser.

import { native } from '../lib/native';
import { useStore, toast, toastFailure } from '../store/core';
import { navigate, openPaneTab } from '../store/panes';
import { hasSidePane, inQuickChat } from '../store/split';
import { basename } from '../lib/paths';
import { lookupMessagePath, type MessagePath } from '../lib/messagePaths';
import { linkTarget } from '../lib/linkTarget';
import { parseRemoteCwd, remoteCwd, remotePathOf } from '../lib/remoteFolder';
import { type LineSpan } from '../lib/lineSpan';
import { modKey } from '../lib/platform';
import { filePreviewKind } from '../../shared/filePreview.mjs';

/**
 * Why main couldn't open it, or '': shell.openPath answers an error text ('' when it opened), and an app
 * launch answers { ok: false, stderr } when the app didn't start.
 */
function openFailure(r: unknown): string {
  if (typeof r === 'string') return r;
  const launch = r as { ok?: unknown; stderr?: unknown } | null | undefined;
  return launch?.ok === false ? String(launch.stderr || "the app didn't start") : '';
}

/** A click that opens nothing says why; the request itself can reject too. */
function reportOpen(result: Promise<unknown>, p: string): void {
  const what = `Couldn't open ${basename(p)}`;
  Promise.resolve(result).then((r) => {
    const why = openFailure(r);
    if (why) toast(`${what}: ${why}`, 'error');
  }, toastFailure(what));
}

/** Open a file or folder in the user's preferred destination (Settings → General); a failure is a toast. */
export function openPath(p: string): void {
  const dest = useStore.getState().prefs.openDestination;
  reportOpen(dest === 'finder' ? native.shell.openPath(p) : native.shell.openIn(dest, p), p);
}

/** Open a file or folder in a named app (VS Code, Cursor, Terminal); a launch that fails is a toast. */
export function openInApp(app: string, p: string): void {
  reportOpen(native.shell.openIn(app, p), p);
}

/** Open a folder in Finder (Explorer on Windows), whatever the preferred destination; a failure is a toast. */
export function showInFinder(p: string): void {
  reportOpen(native.shell.openPath(p), p);
}

/** Open a file in its default app (a folder in Finder), whatever the preferred destination; a failure is a toast. */
export function openFile(p: string): void {
  reportOpen(native.shell.openPath(p), p);
}

/** Show a file or folder selected in Finder (Explorer on Windows); a request that fails is a toast. */
export function revealPath(p: string): void {
  native.shell.reveal(p).catch(toastFailure(`Couldn't show ${basename(p)}`));
}

/** Codex's home: as its app-server says it, else where main reads it while no Codex runs. */
export const codexHomeNow = async (): Promise<string> => useStore.getState().codexHome ?? (await native.fs.configRoots()).codexHome;

/** Open Codex's home, or a file in it; one that can't be found or opened is a toast. */
export function openInCodexHome(file?: string): void {
  codexHomeNow().then((home) => openFile(file ? `${home}/${file}` : home), toastFailure("Couldn't find the settings folder"));
}

/** Open a link in the system browser; one that doesn't open is a toast, not a click that did nothing. */
export function openLink(url: string): void {
  native.shell.openExternal(url).catch(toastFailure("Couldn't open the link"));
}

/** Open a page of the MoPilot website (/credits, /account, /privacy) in the system browser; a failure is a toast. */
export function openMoPilotPage(pathname: string): void {
  native.mopilot.openWeb(pathname).catch(toastFailure("Couldn't open the MoPilot page"));
}

/** A site served by this Mac: "Open local sites in" decides for it, "Open web links in" for the rest. */
function isLocalSite(url: string): boolean {
  const host = URL.canParse(url) ? new URL(url).hostname : '';
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
}

/**
 * Open a web link where Settings → Browser says, a modified click in the other one. Any other link goes to the system (a
 * failure is a toast).
 */
export function openUrl(url: string, modified = false): void {
  if (!/^https?:\/\//i.test(url)) return openLink(url);
  const s = useStore.getState();
  const destination = isLocalSite(url) ? s.prefs.localUrlDestination : s.prefs.webLinkDestination;
  if ((destination === 'default') !== modified || !hasSidePane(s)) openLink(url);
  else openPaneTab('browser', { url, title: url });
}

/** Files with no preview in the file pane: archives, installers, binaries and the office formats it cannot render. */
const NO_PREVIEW = /\.(zip|tar|gz|tgz|bz2|xz|7z|rar|dmg|pkg|iso|key|numbers|pages|odp|exe|dll|so|dylib|bin)$/i;

/** Where a plain click on a local file goes (ChatGPT's routing): a page in the browser, no preview in Finder, the rest in the file pane. */
export function fileOpenRoute(path: string, span: LineSpan = {}): 'browser' | 'finder' | 'pane' {
  if (NO_PREVIEW.test(path)) return 'finder';
  // a page cited at a line is read as source
  if (filePreviewKind(path) === 'html' && span.line === undefined) return 'browser';
  return 'pane';
}

/**
 * Opens a file a reply names outside the app. Whoever wrote the reply picked it, so a click never runs it: a script, a program
 * or an installer (`opens` false) is shown in Finder, unless an editor is the one that opens files.
 */
function openOutside(found: MessagePath): void {
  if (found.opens || useStore.getState().prefs.openDestination !== 'finder') openPath(found.path);
  else revealPath(found.path);
}

/**
 * Open a path a reply names, checked again at the click since it may be gone by now: a folder in Finder, a file beside
 * the conversation (Cmd-click, Ctrl elsewhere: in the preferred app). "~" is the home folder and a relative path is in
 * the chat's folder; one that isn't there is a toast.
 */
export async function openMessagePath(path: string, cwd?: string | null, span: LineSpan = {}, external = false): Promise<void> {
  // a file in a chat on a machine opens in the pane, read through that machine's Host; it is not on this Mac
  const remote = parseRemoteCwd(cwd);
  if (remote) {
    const at = remotePathOf(path, remote.folder);
    // the chat's machine is not known yet: nothing opens here or there
    if (!remote.machineId) return toast('Still checking where this chat runs. Try again in a moment.', 'error');
    if (inQuickChat()) return toast('That file is on another machine. Open this chat in the app to see it.', 'error');
    if (external || !at) return toast('That file is on another machine. It opens in the app.', 'error');
    openPaneTab('file', {
      path: at,
      line: span.line,
      endLine: span.endLine,
      cwd: remoteCwd(remote.machineId, remote.folder),
      title: basename(at),
    });
    // it can't open outside, so a page without a side pane gives way to Home, which shows it
    if (!hasSidePane(useStore.getState())) navigate({ name: 'home' });
    return;
  }
  let found;
  try {
    found = await lookupMessagePath(path, cwd);
  } catch (e) {
    toastFailure(`Couldn't open ${basename(path)}`)(e);
    return;
  }
  if (!found) return toast(`Couldn't find ${basename(path)}`, 'error');
  // an app is a folder too: it is shown there, not started
  if (found.kind === 'dir') return found.opens ? showInFinder(found.path) : revealPath(found.path);
  if (external) return openOutside(found);
  const route = fileOpenRoute(found.path, span);
  // a page opens as a page, in the browser tab main allows for that one file; a file with no preview is shown in Finder
  if (route === 'finder') return revealPath(found.path);
  // nothing would show it beside this page (MoMo, Bots, Quick Chat): it opens in its own app
  if (!hasSidePane(useStore.getState())) return openOutside(found);
  if (route === 'browser') {
    let page;
    try {
      page = await native.browser.allowLocalPage(found.path);
    } catch (e) {
      return toastFailure(`Couldn't open ${basename(found.path)}`)(e);
    }
    if (typeof page === 'string') return openPaneTab('browser', { url: page, title: basename(found.path) });
    // a dev server's entry (a Vite index.html) would sit on its placeholder forever as a file: its source is what's there
    if (page?.needsServer) {
      toast(
        `${basename(found.path)} loads its scripts from a dev server, so it can't open as a page from the disk. Showing its source.`,
        'info',
      );
      span = { line: 1 };
    }
  }
  openPaneTab('file', { path: found.path, line: span.line, endLine: span.endLine, cwd: cwd ?? undefined, title: basename(found.path) });
}

/** A message's link opens where Settings says (a file beside the conversation); Cmd-click (Ctrl elsewhere) in the other place. */
export function openMessageLink(href: string, cwd?: string | null, event?: { metaKey: boolean; ctrlKey: boolean }, asUrl = false) {
  const external = event ? modKey(event) : false;
  const target = linkTarget(href, cwd, asUrl);
  // a web or mail link names no path
  if (!target) return openUrl(href, external);
  void openMessagePath(target.path, cwd, target.span, external);
}
