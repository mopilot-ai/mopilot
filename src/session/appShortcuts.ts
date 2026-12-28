// Window shortcut dispatch, native commands and focus ownership for chat and workspace actions.
import { selectLocalProject } from '../store/localProjectDraft';
import { startWithoutProject } from '../store/newChatDraft';
import { moveToBackground } from '../store/agentWiring';
import { useEffect, useRef } from 'react';
import { SHORTCUT_ACTIONS, resolveShortcut, effectiveBindings } from '../../shared/shortcuts.mjs';
import { nativeShortcutAccelerator } from '../../shared/shortcutKeys.mjs';
import { activePageZooms, paneKeyOwner, zoomWindow } from './shortcutTargets';
import { comboFromEvent } from '../lib/format';
import { terminalTitle, platform } from '../lib/platform';
import { runEnvironmentAction } from './environmentAction';
import { native } from '../lib/native';
import { copyText } from './clipboard';
import { lastCodeBlock } from '../lib/lastCodeBlock';
import { threadHash } from '../lib/deepLink';
import { logoutRoute } from './harness/select';
import { openBugReport } from '../lib/bugReportEvent';
import { openNeededChat } from './openNeededChat';
import { navigate, goBack, goForward, leaveSettings, togglePaneTab, openPaneTab, closeOtherPaneTabs, openChanges } from '../store/panes';
import { cycleSplitFocus } from '../store/splitView';
import { togglePanel } from '../store/shellPanels';
import { panelShown } from '../lib/shellFit';
import { set as setState, get as getState, setPrefs, toast, toastFailure } from '../store/core';
import { createProject, currentCwdForNewChat, newChatHostPick, projectForThread } from '../store/projects';
import { resetNewChatDefaults, clearNewChatProject, temporaryChatBlocked, chatOf } from '../store/chats';
import { applyNewChatDefault } from './newChatStart';
import { archiveThread, openSideChat } from '../store/actions';
import { giveBackToComposer } from '../store/send';
import { viewChats, shownTabs } from '../lib/agentTabs';
import { askClosePaneTab } from '../store/paneTabPins';
import { hideTerminalPanel, isLiveTerminal } from '../lib/terminalClose';
import { resolveEnvironment } from '../lib/environments';
import {
  dispatchComposerCommand,
  closesSidePane,
  leavesSettings,
  shortcutsBlocked as shortcutBlocked,
  shortcutScope,
  textOwnsShortcut,
} from '../lib/shortcutFocus';
import { pasteMatchStyle } from '../lib/plainPaste';
import { takePickerNumber } from '../lib/pickerNumberKeys';
import { numberedSidebarChat } from '../lib/sidebarShortcutTargets';
import { besideWhileDocked, isDocked, windowDocked } from '../lib/docked';
import { momoAllowedNow } from '../lib/momo';
import { momoRouteOf } from '../lib/momoRoute';
import { focusedChat, focusedThread, sameView, sidePaneOpen, viewToken } from '../store/split';
import { openNewChatLink } from './newChatLink';
import { offerConnectionLink } from '../lib/connectionLink';
import { COMPOSER_KEYS } from './composerKeys';
import { nextAttention, sentGoFor } from './sentGo';
import { AGENT_TAB_COMMANDS } from './agentTabCommands';
import { markChatUnread, pinChat } from './chatMenuActions';
import { openChatLink } from './chatLink';
import { shortcutRunner } from './shortcutRunner';
import { commandBlocked, keyRefused, sayWhyNot } from './commandBlocked';
import { pressRecent } from '../lib/recentSwitcher';
import { mouseHistoryButtons, swipeHistory } from './movingAround';
import { stepPrompt } from '../lib/promptStep';
import { findInChat } from '../lib/chatViews';
import { PLAIN_ACTIONS } from './plainActions';

/** Hides the bottom terminal panel, asking first while a command runs in it. */
const hideBottomPanel = () => void hideTerminalPanel(() => setState({ bottomPanelOpen: false }));

export function useShortcuts(groups: { threads: { id: string }[] }[]) {
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  useEffect(() => {
    let disposed = false;
    const focusComposer = () => {
      const view = viewToken(getState());
      return setTimeout(() => {
        if (!disposed && sameView(viewToken(getState()), view)) window.dispatchEvent(new Event('focus-composer'));
      }, 50);
    };
    const flatIds = () => [...new Set(groupsRef.current.flatMap((g) => g.threads.map((t) => t.id)))];
    const step = (dir: 1 | -1) => {
      const ids = flatIds();
      if (!ids.length) return;
      const cur = ids.indexOf(focusedChat(getState()) ?? '');
      const next = ids[(cur + dir + ids.length) % ids.length];
      navigate({ name: 'thread', id: next });
    };
    const openFolder = async () => {
      const view = viewToken(getState());
      const p = await native.dialog.openFolder();
      if (!p || disposed || !sameView(viewToken(getState()), view)) return;
      const id = await createProject(p);
      if (disposed || !sameView(viewToken(getState()), view)) return;
      if (id) selectLocalProject(id);
      navigate({ name: 'home', cwd: p });
    };
    const openNewChat = (temporary: boolean, reuseRunOn: boolean) => {
      if (!temporary) clearNewChatProject(reuseRunOn);
      else if (newChatHostPick()) clearNewChatProject();
      setState({ newChatTemporary: temporary });
      navigate({ name: 'home' });
      focusComposer();
    };
    const targetChat = (target: Element | null = document.activeElement) => {
      const composer = target?.closest<HTMLElement>('[data-composer-chat]');
      const s = getState();
      return composer ? composer.dataset.composerChat || null : focusedChat(s);
    };
    const commandOwner = (tid: string | null) => {
      const view = viewToken(getState());
      const composer = document.activeElement?.closest<HTMLElement>('[data-composer-chat]');
      return () =>
        !disposed &&
        sameView(viewToken(getState()), view) &&
        (!composer || (composer.isConnected && composer.dataset.composerChat === (tid ?? '')));
    };
    const visibleTabs = () => {
      const s = getState();
      return shownTabs(s.paneTabs, viewChats(focusedChat(s), s.paneTabs), chatOf);
    };
    let browserFocus = false;
    // the modifier held with the key being run, for the recent-chats switcher
    let held: string | null = null;
    const runAction = (id: string, tid: string | null): unknown => {
      if (besideWhileDocked(id) || keyRefused(id, { chatId: tid, ids: flatIds() })) return;
      switch (id) {
        case 'archive':
          return tid && archiveThread(tid);
        case 'move-to-background':
          return tid && moveToBackground(tid);
        case 'side-chat':
          return tid && openSideChat(tid);
        case 'mark-unread':
          return tid && markChatUnread(tid);
        case 'new-window':
          return tid && native.win.open(threadHash(tid));
        case 'new-standalone':
          startWithoutProject(false);
          navigate({ name: 'home' });
          return focusComposer();
        case 'copy-code': {
          const view = [...document.querySelectorAll<HTMLElement>('.thread-view')].find((v) => v.dataset.threadId === tid);
          // a long thread renders only the turns near the viewport: the others' code comes from their replies
          const code = view ? lastCodeBlock(view, () => (tid && getState().runtime[tid]?.turns) || []) : null;
          return code === null ? toast('No code block to copy') : copyText(code, 'Copied code block');
        }
        case 'find-in-chat': {
          // a file's code with focus in the side pane finds in the file (src/components/panels/files/FilePreview.tsx)
          const file = document.activeElement?.closest('.file-view');
          if (file?.querySelector('.file-editor')) return file.dispatchEvent(new CustomEvent('find-in-file'));
          // the chat's view opens find (ThreadView); its key never comes from a browser page or terminal (appFocus)
          return findInChat(tid);
        }
        case 'quick-chat':
          return native.win.mini();
        case 'command-menu':
          return setState({ searchOpen: true, searchMode: 'all' });
        case 'pin':
          return tid && pinChat(tid);
        case 'rename':
          return tid && window.dispatchEvent(new CustomEvent('rename-chat', { detail: { threadId: tid } }));
        case 'model-picker':
        case 'project-picker':
          return dispatchComposerCommand(id === 'model-picker' ? 'open-model-picker' : 'open-project-menu');
        case 'environment-action': {
          const t = tid ? getState().threads[tid] : null;
          if (!t) return;
          const rootOf = () => projectForThread(t, getState().savedProjects)?.roots[0]?.path ?? t.cwd;
          const root = rootOf();
          const ownerCurrent = commandOwner(tid);
          const current = () => ownerCurrent() && getState().threads[tid!] === t && rootOf() === root;
          return resolveEnvironment(root)
            .then((env) => {
              if (!current()) return;
              const action = env.actions.find((a) => a.command);
              if (action) runEnvironmentAction(action, t.cwd);
              else toast('This project has no actions');
            })
            .catch((error) => {
              if (current()) toastFailure('Could not run the environment action')(error);
            });
        }
        // the whole window zooms, every app window with it
        case 'font-increase':
        case 'font-decrease':
        case 'font-reset':
          return zoomWindow(id === 'font-reset' ? 0 : id === 'font-increase' ? 1 : -1);
        // a <webview> page (view tabs off) has no zoom of its own: the window zooms, as before
        case 'browser-zoom-in':
        case 'browser-zoom-out':
        case 'browser-zoom-reset':
          if (!activePageZooms()) return zoomWindow(id === 'browser-zoom-reset' ? 0 : id === 'browser-zoom-in' ? 1 : -1);
          return window.dispatchEvent(new CustomEvent('workspace-shortcut', { detail: { id, paneId: getState().paneActive } }));
        case 'full-view':
          return getState().diffPanel.open && setState((s) => ({ paneFull: !s.paneFull }));
        case 'cycle-layout': {
          const s = getState();
          return s.diffPanel.open
            ? s.paneFull
              ? setState({ diffPanel: { ...s.diffPanel, open: false }, paneFull: false })
              : setState({ paneFull: true })
            : s.paneTabs.length && setState({ diffPanel: { ...s.diffPanel, open: true }, paneFull: false });
        }
        case 'toggle-workspace':
          return setState((s) => ({ diffPanel: { ...s.diffPanel, open: !s.diffPanel.open } }));
        case 'close-tab':
        case 'close-other-tabs': {
          const tabs = visibleTabs();
          const s = getState();
          const inWorkspace = sidePaneOpen(s) && (browserFocus || s.paneFull || !!document.activeElement?.closest('.side-pane, .tb-tabs'));
          const active = tabs.find((t) => t.id === s.paneActive) ?? tabs[0];
          if (inWorkspace && active) {
            if (id === 'close-tab') askClosePaneTab(active.id);
            else closeOtherPaneTabs(active.id, 'others');
          } else if (id === 'close-tab') window.close();
          return;
        }
        case 'next-pane':
        case 'prev-pane':
          return cycleSplitFocus(id === 'next-pane' ? 1 : -1);
        case 'prev-prompt':
        case 'next-prompt':
          return stepPrompt(tid, id === 'next-prompt');
        case 'recent-chat-prev':
        case 'recent-chat-next':
        case 'prev-chat':
        case 'next-chat': {
          const dir = id.includes('next') ? 1 : -1;
          const s = getState();
          const tabs = visibleTabs();
          if (sidePaneOpen(s) && tabs.length && (browserFocus || s.paneFull || document.activeElement?.closest('.side-pane, .tb-tabs'))) {
            const i = tabs.findIndex((t) => t.id === s.paneActive);
            return setState({ paneActive: tabs[(i + dir + tabs.length) % tabs.length].id });
          }
          return id.startsWith('recent-') ? pressRecent(dir, held) : step(dir);
        }
        case 'clear-terminal':
        case 'terminal-find':
        case 'split-terminal-right':
        case 'split-terminal-down':
        case 'close-terminal-pane':
        case 'next-terminal-pane':
        case 'prev-terminal-pane':
        case 'move-terminal-pane-left':
        case 'move-terminal-pane-right':
        case 'move-terminal-pane-up':
        case 'move-terminal-pane-down':
        case 'browser-address':
        case 'browser-back':
        case 'browser-forward':
        case 'browser-reload':
        case 'browser-reload-cache':
        case 'browser-copy-url':
        case 'browser-annotate':
        case 'browser-find':
        case 'browser-find-next':
        case 'browser-find-previous':
          return window.dispatchEvent(new CustomEvent('workspace-shortcut', { detail: { id, paneId: getState().paneActive } }));
        case 'temporary-chat':
          return handle('new-temp-chat');
        default:
          if (Object.hasOwn(COMPOSER_KEYS, id))
            return dispatchComposerCommand(COMPOSER_KEYS[id].name, { detail: COMPOSER_KEYS[id].detail });
          if (/^(chat|recent)-[1-9]$/.test(id)) {
            const chat = numberedSidebarChat(id, () =>
              id.startsWith('recent-') ? groupsRef.current.at(-1)!.threads.map((t) => t.id) : flatIds(),
            );
            return chat && navigate({ name: 'thread', id: chat });
          }
          return handle(id, undefined, true);
      }
    };
    const execute = async (id: string, tid: string | null) => {
      const current = commandOwner(tid);
      try {
        return await runAction(id, tid);
      } catch (error) {
        if (current()) toastFailure('Could not run the shortcut')(error);
      }
    };
    const handle = (cmd: string, arg?: unknown, fromShortcut = false): unknown => {
      if (besideWhileDocked(cmd)) return;
      const s = getState();
      switch (cmd) {
        case 'shortcut': {
          const d = typeof arg === 'string' ? { id: arg } : (arg as { id?: string; combo?: string } | null);
          if (!d || typeof d.id !== 'string') return;
          // the open model picker's list takes ⌘1 to ⌘9 for its rows before the window's "Go to chat"
          const digit = /^chat-([1-9])$/.exec(d.id);
          if (digit && takePickerNumber(Number(digit[1]))) return;
          if (shortcutBlocked()) return;
          const scope = shortcutScope(document.activeElement);
          const action = d.combo
            ? paneKeyOwner(
                resolveShortcut(d.combo, s.prefs.keybindings, scope, platform),
                d.combo,
                s.prefs.keybindings,
                document.activeElement,
              )
            : SHORTCUT_ACTIONS.find((a) => a.id === d.id);
          return action && execute(action.id, targetChat());
        }
        case 'settings': {
          // ⌘, again (no section asked for) closes Settings, but not in a window the menu had to bring up (`reveal`)
          const section = typeof arg === 'string' && arg !== 'reveal' ? arg : undefined;
          if (!section && s.route.name === 'settings') return arg === 'reveal' ? undefined : leaveSettings();
          return navigate({ name: 'settings', section });
        }
        // Chrome's side panel opening the app's Scheduled page (electron/app/chromePanel.cjs)
        case 'scheduled':
          return navigate({ name: 'scheduled' });
        // a new chat with a task drafted for the user to send (the Chrome extension's Try it, app/chromeAskNotice.cjs)
        // the new chat's box once it is on screen, else its saved draft, after anything already there, never over it
        case 'new-chat-draft':
          openNewChat(false, false);
          if (typeof arg === 'string') setTimeout(() => giveBackToComposer(null, arg));
          return;
        // a mopilot://settings/connections… link: ConnectionLinks.tsx fills in what it asks for
        case 'connections-link':
          return offerConnectionLink(arg);
        // a mopilot://chat/<id> link: shows that chat, or says none matches (never sends or runs anything)
        case 'open-chat-link':
          return openChatLink(arg);
        // a mopilot:// link (the macOS Quick Actions): a new chat in a folder and/or with text drafted, never sent
        case 'new-chat-link': {
          const view = viewToken(s);
          setState({ newChatTemporary: false });
          return openNewChatLink(arg, {
            createProject,
            clearProject: clearNewChatProject,
            noProject: () => startWithoutProject(false),
            setProject: selectLocalProject,
            home: (cwd) => {
              navigate({ name: 'home', ...(cwd ? { cwd } : {}) });
              focusComposer();
            },
            draft: (text) => setTimeout(() => giveBackToComposer(null, text)),
            stale: () => disposed || !sameView(viewToken(getState()), view),
          }).catch(toastFailure('Could not open the link'));
        }
        case 'new-chat-default':
          resetNewChatDefaults();
          applyNewChatDefault();
          return handle('new-chat');
        case 'new-chat':
        case 'new-temp-chat': {
          // ⇧⌘N on a basic harness runs on another harness (store/chats.ts): refused, with why, when that can't run here
          const blocked = cmd === 'new-temp-chat' ? temporaryChatBlocked(s) : null;
          if (blocked) return toast(blocked, 'error');
          return openNewChat(cmd === 'new-temp-chat', true);
        }
        case 'open-folder':
          return openFolder();
        case 'toggle-sidebar':
          return togglePanel('sidebar');
        case 'open-terminal': {
          const right = s.prefs.defaultTerminal === 'right';
          const hides = arg !== 'reveal' && !isDocked();
          const onTerminal = s.diffPanel.open && s.paneTabs.some((t) => t.id === s.paneActive && isLiveTerminal(t));
          if (hides && right && onTerminal) return setState({ diffPanel: { ...s.diffPanel, open: false } });
          if (hides && !right && s.bottomPanelOpen) return hideBottomPanel();
          if (!right) return setState({ bottomPanelOpen: true });
          const existing = visibleTabs().findLast(isLiveTerminal);
          if (existing) return setState({ paneActive: existing.id, diffPanel: { ...s.diffPanel, open: true } });
          const cwd = focusedThread(s)?.cwd ?? currentCwdForNewChat();
          return openPaneTab('terminal', { cwd, title: terminalTitle(cwd) });
        }
        case 'toggle-bottom-panel':
          return s.bottomPanelOpen ? hideBottomPanel() : setState({ bottomPanelOpen: true });
        case 'toggle-private-details':
          return setPrefs({ hidePrivateDetails: !s.prefs.hidePrivateDetails });
        case 'toggle-summary':
          return togglePanel('summary');
        case 'search':
          return setState({ searchOpen: true, searchMode: 'all' });
        case 'search-files':
          return setState({ searchOpen: true, searchMode: 'files' });
        // the activity view is the sidebar's: with the sidebar closed, the key opens both
        case 'toggle-activity': {
          const covered = /^(settings|scheduled|plugins|review|bots|issues|momo)$/.test(s.route.name); // their own side column
          if (covered) navigate({ name: 'home' });
          else if (panelShown(s, 'sidebar')) return setState({ activityView: !s.activityView });
          if (!panelShown(getState(), 'sidebar')) togglePanel('sidebar');
          return setState({ activityView: true });
        }
        case 'prev-chat':
        case 'next-chat':
          return runAction(cmd, targetChat());
        case 'back':
          return goBack();
        case 'forward':
          return goForward();
        case 'swipe':
          return swipeHistory(arg);
        case 'shortcuts':
          return navigate({ name: 'settings', section: 'shortcuts' });
        case 'logout':
          // never removes the account in use: the page opens on the chat's account and the user signs out there
          return navigate(logoutRoute(focusedChat(s), s));
        case 'toggle-changes':
          return togglePaneTab('changes');
        case 'open-changes':
          return openChanges();
        case 'toggle-files':
          return togglePaneTab('files');
        case 'open-chat':
          return typeof arg === 'string' ? openNeededChat(arg) : undefined;
        case 'momo':
          // an account MoMo is not allowed for (or not yet known) gets nothing: the command is a no-op
          return momoAllowedNow() ? navigate(momoRouteOf(arg)) : undefined;
        case 'docked':
          return windowDocked(arg === true);
        case 'open-browser-tab':
          return openPaneTab('browser', typeof arg === 'string' ? { url: arg, title: arg } : {});
        case 'new-standalone':
          return runAction('new-standalone', null);
        case 'copy-cwd': {
          const cwd = focusedThread(s)?.cwd ?? currentCwdForNewChat();
          return copyText(cwd, 'Copied working directory');
        }
        case 'clear-unreads':
          return setState({ unread: {} });
        case 'next-attention': {
          const id = nextAttention(flatIds(), s, focusedChat(s));
          return id && navigate({ name: 'thread', id });
        }
        case 'start-voice':
          return dispatchComposerCommand('start-voice');
        case 'paste-plain':
          return pasteMatchStyle();
        case 'about':
          return navigate({ name: 'settings', section: 'about' });
        case 'report-bug':
          return openBugReport(focusedChat(s));
        default:
          if (Object.hasOwn(PLAIN_ACTIONS, cmd)) return PLAIN_ACTIONS[cmd]!();
          if (fromShortcut) throw new Error(`Unknown shortcut action: ${cmd}`);
          return AGENT_TAB_COMMANDS[cmd]?.(arg);
      }
    };
    const offApp = native.app.onCommand(sayWhyNot(handle, () => ({ chatId: targetChat(), ids: flatIds() })));
    const offSent = sentGoFor(flatIds, getState, navigate, () => handle('new-chat'), toast);
    shortcutRunner.current = (id) => execute(id, focusedChat(getState()));
    shortcutRunner.blocked = (id) => commandBlocked(id, { chatId: focusedChat(getState()), ids: flatIds() });
    const workspace = (e: Event) => {
      const d = (e as CustomEvent<{ combo: string; paneId: string }>).detail;
      const s = getState();
      if (!d || d.paneId !== s.paneActive || !s.diffPanel.open || shortcutBlocked()) return;
      const action = resolveShortcut(d.combo, s.prefs.keybindings, 'browser', platform);
      browserFocus = true;
      try {
        if (action) void execute(action.id, targetChat());
      } finally {
        browserFocus = false;
      }
    };
    window.addEventListener('browser-shortcut', workspace);
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      const st = getState();
      const target = e.target instanceof Element ? e.target : null;
      if (shortcutBlocked()) return;
      if (document.querySelector('.approval-card') && !e.metaKey && !e.ctrlKey && !e.altKey && /^(Enter|Escape|[1-9])$/.test(e.key)) return;
      if (closesSidePane(e, sidePaneOpen(st))) {
        e.preventDefault();
        setState({ diffPanel: { ...st.diffPanel, open: false } });
        return;
      }
      if (leavesSettings(e, st.route, target)) {
        e.preventDefault();
        leaveSettings();
        return;
      }
      const combo = comboFromEvent(e);
      if (textOwnsShortcut(combo, target)) return;
      const scope = shortcutScope(target);
      const action =
        combo && paneKeyOwner(resolveShortcut(combo, st.prefs.keybindings, scope, platform), combo, st.prefs.keybindings, target);
      if (!action) return;
      // Native menu accelerators consume these keys. Custom bindings use the same single path.
      if (
        action.menu &&
        effectiveBindings(action, st.prefs.keybindings, platform).some((k) => k === combo && nativeShortcutAccelerator(k, platform))
      )
        return;
      e.preventDefault();
      held = e.ctrlKey ? 'Control' : e.metaKey ? 'Meta' : e.altKey ? 'Alt' : null;
      if (!e.repeat || action.repeat) void execute(action.id, targetChat(target));
      held = null;
    };
    window.addEventListener('keydown', onKey);
    const offMouse = mouseHistoryButtons();
    return () => {
      disposed = true;
      Object.assign(shortcutRunner, { current: null, blocked: null });
      offApp();
      offSent();
      offMouse();
      window.removeEventListener('browser-shortcut', workspace);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}
