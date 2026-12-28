// The right-hand side pane: its tabs for changes, files, skills, browser, terminal, side chats and background tasks.

import { NotesChat } from '../ui/notes/notesTarget';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { dragPaneWidth, fitPaneWidth, openingPaneWidth, paneLane, paneWidthGroup, rememberPaneWidth } from '../../lib/paneLayout';
import { get as getState, setPrefs, set as setState, useStore } from '../../store/core';
import { DiffPanel } from './DiffPanel';
import { MachineFolderNote } from './MachineFolderNote';
import { parseRemoteCwd } from '../../lib/remoteFolder';
import { useChatMachine } from '../../lib/chatMachine';
import { isDocked, useDocked } from '../../lib/docked';
import { FilesPanel, FilePreview } from './FilesPanel';
import { SkillPanel } from './SkillPanel';
import { PlanPanel } from './PlanPanel';
import { OutputsPanel } from './OutputsPanel';
import { UsagePanel } from './UsagePanel';
import { BrowserPanel } from './BrowserPanel';
import { ArtifactPanel } from './ArtifactPanel';
import { TerminalSplit } from './TerminalSplit';
import { askClosePaneTab } from '../../store/paneTabPins';
import { recheckClaude } from '../../session/harness/claude';
import { Composer } from '../composer/Composer';
import { ThreadView } from '../thread/ThreadView';
import { TasksTab } from '../tasks/TasksTab';
import { chatOf } from '../../store/chats';
import { closePaneTab, openChanges, setTerminalLayout } from '../../store/panes';
import { sidePaneMoves } from '../../store/terminalMoves';
import { askedFor, unasked } from '../../store/unaskedPanes';
import { fileTabGone, noteFileShown, tabWorktree } from '../../store/fileTabMainCopy';
import { ignoring } from '../../lib/ignored';
import { frontTab, inView, paneLayer, viewChats } from '../../lib/agentTabs';
import { usePaneSpring } from './usePaneSpring';
import { PaneClosed } from '../../lib/paneClosed';
import { startEdgeDrag } from '../../lib/edgeDrag';
import { projectToolLayout, rememberToolLayout, toolLayoutScope, useToolLayout } from '../../lib/toolPaneLayout';
import { ToolPaneGrid, toolCell } from './ToolPaneGrid';

// loaded on first use: a chat on a machine reads its files and changes through its Host (they bring the diff and file views with them)
const MachineChanges = lazy(() => import('./MachineChanges').then((m) => ({ default: m.MachineChanges })));
const RemoteFilesPanel = lazy(() => import('./files/RemoteFiles').then((m) => ({ default: m.RemoteFilesPanel })));
const RemoteFilePreview = lazy(() => import('./files/RemoteFiles').then((m) => ({ default: m.RemoteFilePreview })));

/** While the pane's width spring runs, its edge moves tens of pixels between frames: a press this far inside still means the edge. */
const SPRING_GRAB_PX = 64;

/** Right-hand pane hosting changes, files, skills, browser, terminal and side chat tabs. */
export function SidePane({
  cwd,
  threadId,
  leaving = false,
  hidden = false,
}: {
  cwd: string;
  threadId: string | null;
  leaving?: boolean;
  hidden?: boolean;
}) {
  const tabs = useStore((s) => s.paneTabs);
  // a folder on a machine has no git or files here: those tabs say so instead of reading this Mac
  const { machine, pending } = useChatMachine(threadId);
  const active = useStore((s) => s.paneActive);
  const agentTabs = useStore((s) => s.agentTabs);
  // whether the built-in browser is signed in to claude.ai: an artifact tab shows its page only then
  const claudeSignedIn = useStore((s) => s.claudeSite?.signedIn ?? null);
  useStore((s) => s.segments); // chatOf follows switched chats
  // an agent's browser tabs show only in their chat's view; they stay mounted (and painted behind
  // the pane while an agent drives them) so the agent keeps working while another chat is on screen
  const chats = viewChats(threadId, tabs);
  const shown = tabs.filter((t) => inView(t, chats, chatOf)).length;
  const front = frontTab(tabs, active, chats, chatOf);
  const scope = toolLayoutScope(threadId);
  const savedLayout = useToolLayout(scope);
  const layout = projectToolLayout(
    savedLayout,
    tabs.filter((t) => inView(t, chats, chatOf)).map((t) => t.id),
    front,
  );
  useLayoutEffect(() => rememberToolLayout(scope, layout), [scope, layout]);
  // the width the user last chose for the kind in front when the pane opens (a side chat, tasks and terminals apart)
  const group = useRef(paneWidthGroup(tabs.find((t) => t.id === front)?.kind));
  group.current = paneWidthGroup(tabs.find((t) => t.id === front)?.kind);
  const [width, setWidth] = useState(() => openingPaneWidth(window.innerWidth, getState().prefs?.paneWidths, group.current));
  // the width it was opened at or dragged to, which it has again once a lane that was too narrow for it has room (as the
  // terminal panel keeps its height)
  const wanted = useRef(width);
  const give = useCallback((w: number) => {
    wanted.current = w;
    setWidth(w);
  }, []);
  // Opening the pane without a tab shows Changes, like the official toggle.
  useEffect(() => {
    if (!shown && !leaving && !hidden) openChanges();
  }, [shown, leaving, hidden]);
  const full = useStore((s) => s.paneFull);
  // a turn may remove a worktree: what its file tabs showed is then kept up closely behind a closed pane too
  const turnRuns = useStore((s) => !!s.runtime?.[threadId ?? '']?.activeTurnId);
  // put away by the user or the page, not by the docked window: from there the pane comes back at the width it had, and
  // a terminal in front without taking the keyboard from the composer
  const docked = useDocked();
  const before = useRef(hidden);
  if (!docked) before.current = hidden;
  const closed = before.current;
  const ref = useRef<HTMLDivElement>(null);
  const edgeRef = useRef<HTMLDivElement>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  // the width springs open and shut, and reverses mid-way from where the edge is (Codex's right panel)
  const settleSpring = usePaneSpring(ref, leaving, width, full);
  // Measure before painting: window width includes the sidebar and can crowd out the chat. A pane kept mounted behind
  // (its browser pages and shells stay) opens again at the width remembered for the kind then in front. Docked, the lane is
  // the small window's: a tab that ends full view there leaves the width from before it.
  useLayoutEffect(() => {
    const lane = ref.current?.parentElement;
    if (!full && !closed && !isDocked() && lane) give(openingPaneWidth(lane.clientWidth, getState().prefs?.paneWidths, group.current));
  }, [full, closed, give]);
  // The title bar tab strip follows the pane's real width (it fills the window in full view).
  useEffect(() => {
    const el = ref.current!;
    const lane = el.parentElement;
    const ro = new ResizeObserver(() => {
      // a drag owns the width and the tab strip's until it is released (its frames write both, and fit the lane)
      if (stopDrag.current) return;
      setState({ paneWidth: Math.round(el.getBoundingClientRect().width) });
      // a window made smaller after the pane opened must not leave it wider than the room (its cards and Stop buttons would clip)
      if (lane && !isDocked()) setWidth(fitPaneWidth(wanted.current, lane.clientWidth));
    });
    ro.observe(el);
    if (lane) ro.observe(lane);
    return () => {
      ro.disconnect();
      stopDrag.current?.();
      setState({ paneWidth: 0, paneFull: false });
    };
  }, []);
  const beginDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = ref.current!;
    const sx = e.clientX;
    // the width on screen, not the one the spring is heading for: a press that starts mid-spring must not jump
    const sw = el.offsetWidth || width;
    stopDrag.current?.();
    settleSpring();
    // the pane and the title bar's tab strip follow each frame straight from here, so what the pane holds (a diff of
    // thousands of lines) is not rendered again on every move (#2049); its width state changes on release
    stopDrag.current = startEdgeDrag(
      { currentTarget: edgeRef.current!, pointerId: e.pointerId },
      {
        axis: 'column',
        // the lane the pane shares with the chat, not the window (the sidebar is part of the window too), read each
        // frame: a window resized mid-drag must not leave the pane wider than the room
        size: (ev) => dragPaneWidth(sw, sx - ev.clientX, paneLane(el)),
        apply: (w) => {
          el.style.width = `${w}px`;
          el.style.setProperty('--pane-w', `${w}px`);
          setState({ paneWidth: w });
        },
        ended: () => {
          stopDrag.current = null;
        },
        commit: (w) => {
          give(w);
          // the next pane of this kind opens at this share of its lane, as Claude Desktop keeps each pane's size
          setPrefs({ paneWidths: rememberPaneWidth(getState().prefs?.paneWidths, group.current, w, paneLane(el)) });
        },
      },
    );
  };
  // The edge moves left under the pointer while the pane springs open: a press a frame or two after reaching for it
  // lands inside the pane, on the side chat's selectable transcript. While the width animation runs, that strip grabs
  // the edge instead, so the press resizes the pane and selects nothing.
  const grabSpringEdge = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || full) return;
    // the edge, the dividers inside the pane, and controls keep their presses
    const target = e.target as Element;
    if (target.closest('.pane-resize, .tool-tile-divider, .term-divider')) return;
    if (target.closest('button, a, input, textarea, select, [role="button"], [contenteditable="true"]')) return;
    const el = ref.current!;
    if (typeof el.getAnimations !== 'function') return;
    const springing = el.getAnimations().some((a) => a.playState === 'running');
    if (!springing || e.clientX - el.getBoundingClientRect().left > SPRING_GRAB_PX) return;
    // this press is for the edge that just moved past it, not for what lies under the pointer; cancelling it keeps
    // the press from starting a text selection on the content (the handle's own press is already unselectable)
    e.preventDefault();
    e.stopPropagation();
    beginDrag(e);
  };
  return (
    <div
      ref={ref}
      hidden={hidden}
      className={`side-pane ${full ? 'full' : ''} ${leaving ? 'leaving' : ''}`}
      style={full ? undefined : ({ width, '--pane-w': `${width}px` } as CSSProperties)}
      onPointerDownCapture={grabSpringEdge}
    >
      <div
        ref={edgeRef}
        className="pane-resize"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          beginDrag(e);
        }}
        // a double-click puts the pane back at its default width, as Claude Desktop's panel edges do, and forgets the one chosen
        onDoubleClick={() => {
          const lane = paneLane(ref.current!);
          const widths = rememberPaneWidth(getState().prefs?.paneWidths, group.current, null, lane);
          setPrefs({ paneWidths: widths });
          give(openingPaneWidth(lane, widths, group.current));
        }}
      />
      {full && threadId && (
        // Full view keeps the chat reachable through a floating composer, as in the official app.
        <div className="pane-float-composer">
          <Composer threadId={threadId} variant="thread" />
        </div>
      )}
      {/* `hidden`, not `leaving`: a pane still sliding shut shows what it reads */}
      <PaneClosed.Provider value={hidden}>
        <ToolPaneGrid scope={scope} layout={layout} tabs={tabs} select={(id) => setState({ paneActive: id })}>
          {tabs.map((t) => {
            // Browser tabs stay mounted so pages keep their state while another tab is shown.
            const tile = layout.ids.indexOf(t.id);
            const visible = tile >= 0;
            const layer = paneLayer(t, visible ? t.id : front, agentTabs);
            return (
              <div
                key={t.id}
                className={`pane-tab-body ${layer === 'back' ? 'pane-tab-back' : ''}`}
                hidden={layer === 'none'}
                inert={layer === 'back'}
                aria-hidden={layer === 'back' || undefined}
                style={visible ? toolCell(layout, tile) : undefined}
                data-tool-tab={t.id}
                onFocusCapture={() => !hidden && !leaving && visible && active !== t.id && setState({ paneActive: t.id })}
                onPointerDownCapture={() => visible && active !== t.id && setState({ paneActive: t.id })}
              >
                {t.kind === 'changes' &&
                  visible &&
                  (machine ? (
                    machine.away ? (
                      <MachineFolderNote machine={machine} what="Changes" />
                    ) : (
                      <Suspense fallback={null}>
                        <MachineChanges machine={machine} threadId={threadId} />
                      </Suspense>
                    )
                  ) : (
                    !pending && <DiffPanel cwd={cwd} threadId={threadId} />
                  ))}
                {t.kind === 'files' &&
                  visible &&
                  (machine ? (
                    machine.away ? (
                      <MachineFolderNote machine={machine} what="Files" />
                    ) : (
                      <Suspense fallback={null}>
                        <RemoteFilesPanel machine={machine} threadId={threadId} />
                      </Suspense>
                    )
                  ) : (
                    !pending && (
                      <NotesChat.Provider value={threadId}>
                        <FilesPanel cwd={cwd} chatId={threadId} />
                      </NotesChat.Provider>
                    )
                  ))}
                {t.kind === 'file' && t.path && visible && parseRemoteCwd(t.cwd) && (
                  <Suspense fallback={null}>
                    <RemoteFilePreview
                      chatId={threadId}
                      machineId={parseRemoteCwd(t.cwd)!.machineId}
                      path={t.path}
                      line={t.line}
                      endLine={t.endLine}
                      reload={t.version}
                    />
                  </Suspense>
                )}
                {t.kind === 'file' && t.path && visible && !parseRemoteCwd(t.cwd) && machine && !t.cwd && (
                  <MachineFolderNote machine={machine} what="Files" />
                )}
                {t.kind === 'file' && t.path && visible && !parseRemoteCwd(t.cwd) && !(machine && !t.cwd) && !pending && (
                  <NotesChat.Provider value={threadId}>
                    <FilePreview
                      chatId={threadId}
                      path={t.path}
                      line={t.line}
                      endLine={t.endLine}
                      cwd={t.cwd ?? cwd}
                      revision={t.version}
                      onShown={(text) => noteFileShown(t.id, text)}
                      whileClosed={tabWorktree(getState(), t) ? (turnRuns ? 'often' : 'seldom') : undefined}
                      onGone={() => {
                        fileTabGone(t.id).catch(ignoring("show a gone file tab's main copy"));
                      }}
                    />
                  </NotesChat.Provider>
                )}
                {t.kind === 'plan' && t.threadId && visible && <PlanPanel threadId={t.threadId} plan={t.plan} />}
                {t.kind === 'outputs' && t.threadId && visible && <OutputsPanel threadId={t.threadId} />}
                {t.kind === 'usage' && t.threadId && visible && <UsagePanel threadId={t.threadId} />}
                {t.kind === 'skill' && t.path && <SkillPanel path={t.path} />}
                {t.kind === 'chat' && t.threadId && <ThreadView threadId={t.threadId} inPane readOnly={!!t.readOnly} />}
                {t.kind === 'tasks' && visible && <TasksTab tab={t} chatId={t.threadId!} cwd={cwd} />}
                {t.kind === 'browser' && <BrowserPanel tabId={t.id} cwd={cwd} threadId={threadId} layer={layer} />}
                {t.kind === 'artifact' && <ArtifactPanel tab={t} shown={!hidden && visible} signedIn={claudeSignedIn} />}
                {t.kind === 'terminal' && (
                  <div className="pane-term">
                    <TerminalSplit
                      tab={{
                        id: t.id,
                        cwd: t.cwd ?? cwd,
                        title: t.title ?? '',
                        command: t.command,
                        input: t.input,
                        signIn: t.signIn,
                        env: t.env,
                        // a command that failed leaves its last lines: they say why (a machine that refuses, a sign-in cut short)
                        keep: t.command && (t.keepOutput ? 'any' : 'failed'),
                      }}
                      layout={t.termLayout}
                      focused={t.termFocus}
                      visible={!closed && visible}
                      onLayout={(termLayout, termFocus) => setTerminalLayout(t.id, termLayout, termFocus)}
                      onExit={() => closePaneTab(t.id)}
                      onPaneExit={(pane) => pane === t.id && t.title === 'claude auth login' && void recheckClaude(t.account)}
                      onClose={() => askClosePaneTab(t.id)}
                      moves={sidePaneMoves}
                      unasked={unasked}
                      asked={() => askedFor(t.id)}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </ToolPaneGrid>
      </PaneClosed.Provider>
    </div>
  );
}
