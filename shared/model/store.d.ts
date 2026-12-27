// A window's core state, as types only: turns and their items, a chat's runtime, attachments, pending requests,
// projects, prefs and goals. The store (src/store/types.ts) re-exports them with its defaults and prefs loaders.
import type { DiffCommentRange } from '../diffComments.mjs';
import type { HarnessId, HarnessKind, Selection } from './harness';
import type { AnsweredQuestion, RequestBody, RequestMethod } from './requests';
import type { ThreadItem } from '../../src/protocol/v2/ThreadItem';
import type { ThreadTokenUsage } from '../../src/protocol/v2/ThreadTokenUsage';
import type { TurnPlanStep } from '../../src/protocol/v2/TurnPlanStep';

/** An app Open in can send a file or folder to (Settings → General keeps the preferred one; src/lib/openApps.ts lists them). */
export type OpenApp = 'finder' | 'vscode' | 'cursor' | 'zed' | 'xcode' | 'terminal' | 'iterm';

/**
 * A client-side line in a chat (an account move, a usage limit, a harness switch). It is kept among a turn's
 * items, though the protocol's ThreadItem has no such variant.
 */
export interface StatusNoteItem {
  type: 'statusNote';
  id: string;
  kind: string;
  text: string;
  handoff?: string;
  /** kind 'switch': what the handoff carried (shared/model/harness.d.ts HandoffReceipt) */
  receipt?: import('./handoffReceipt').HandoffReceipt;
  /** kind 'switch': the switch lowered Full access to this row; its words are in `text`, and the divider offers to raise the chat again */
  lowered?: { from: 'full-access'; to: string };
  /** kind 'switch' with `lowered`: the words of `text` before what was lowered, for the divider's first line */
  head?: string;
  /** kind 'task': a background task that settled (or started) here, shown as a task event card instead of text */
  task?: TaskEvent;
  /** kind 'answers': the questions an agent asked and what was answered, shown as the answered-questions card */
  answers?: AnsweredQuestion[];
  /** kind 'control': the app computer use refused (src/lib/controlRefusal.ts), as the agent named it and as a person reads it */
  refused?: RefusedApp;
  /** kind 'wake': what woke the turn this note heads (a monitor's event, a scheduled check-in), no one having typed it */
  wake?: WakeNote;
  /** kind 'nudge': an open loop MoMo brought up (electron/app/momoNudges.cjs), with why */
  nudge?: NudgeNote;
  /** kind 'routine': a routine's run that ended, behind the `momo.routineCards` flag (electron/momo/routineCardNote.cjs) */
  routine?: RoutineNote;
  /** kind 'draft': a message MoMo wrote for the user to review (electron/momo/draftTools.cjs), shown as a card */
  draft?: DraftNote;
  /** kind 'draft': how far the user's Send got (shared/momoDraftSend.mjs), the receipt; read by the phone's rows */
  send?: import('../momoDraftSend.mjs').Send;
  /** kind 'brief': a line of MoMo's morning brief (electron/app/momoBrief.cjs), or with this a suggestion card (Hide, Start) */
  suggestion?: { id: string; title: string; source: string };
}

/** The words of a draft MoMo showed: who it is for (may be nobody), its one-line subject and its body. */
export interface DraftNote {
  to: string[];
  subject: string;
  body: string;
}

/**
 * Why MoMo brought up an open loop: the loop (`title`), the user's own words (`quote`) and when they said them, what
 * fired (`trigger`: due, event, stale or close) and that said in words (`why`).
 */
export interface NudgeNote {
  loopId: string;
  title: string;
  quote: string;
  saidAt: number;
  trigger: string;
  why: string;
}

/** A routine's run that ended: its name, whether it finished, the run's own chat (when it had one), and why it didn't finish. */
export interface RoutineNote {
  name: string;
  completed: boolean;
  /** The run's own chat, to open it; absent when the run never got one (its sources were all unready, or it failed to start). */
  chatId?: string | null;
  /** Why it didn't finish, when known: 'blocked' (its sources aren't connected) is the only reason Open Sources answers. */
  reason?: string | null;
}

/**
 * What woke a turn no one typed: `key` is the watch it came from (a monitor's task id, every check-in one), `label` what
 * that watch is ("CI run 401…", the check-in's prompt), `detail` what this wake reported and `failed` whether it said
 * something went wrong.
 */
export interface WakeNote {
  by: 'monitor' | 'checkin';
  key: string;
  label: string;
  detail: string | null;
  failed: boolean;
}

/** An app computer use refused in a turn: `app` as the agent named it (a bundle id or a name), `name` as a person reads it. */
export interface RefusedApp {
  app: string;
  name: string;
}

/** One background task's state change, as the transcript's task event card shows it. */
export interface TaskEvent {
  taskId: string;
  kind: 'agent' | 'shell' | 'workflow' | 'monitor' | 'task';
  title: string;
  status: 'running' | 'completed' | 'failed' | 'stopped';
  durationMs: number | null;
  /** the tool call (Claude) or command item (Codex) that started the task: its step row stands for the task in the transcript */
  toolUseId?: string | null;
}

export interface TurnState {
  id: string;
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress';
  items: ThreadItem[];
  startedAt: number | null;
  completedAt: number | null;
  durationMs: number | null;
  error: { message: string; additionalDetails?: string | null } | null;
  /** client-side timing per item (ms epoch) */
  itemTimes: Record<string, { start: number; end?: number }>;
  diff?: string;
  /** its edits were undone from its Edited card (Redo clears it): it no longer counts as changes */
  undone?: boolean;
  /** `steered`: the messages steered into the turn when the plan came (src/store/turnPlan.ts); none for a plan read from disk */
  plan?: { explanation: string | null; steps: TurnPlanStep[]; steered?: number };
  /** sent in plan mode: its last message is the plan when the model writes no plan item */
  planMode?: boolean;
  /** its person stopped it (Stop, Esc, or Esc on the desktop): "You stopped after Ns" (src/store/stoppedByYou.ts) */
  stoppedByYou?: boolean;
}

export interface ThreadRuntime {
  loaded: boolean;
  loading: boolean;
  turns: TurnState[];
  olderCursor: string | null;
  /** How many of the chat's turns sit above `turns`, known for a chat that switched harness while paged: segments count from the chat's first turn. */
  turnsAbove?: number;
  activeTurnId: string | null;
  tokenUsage: ThreadTokenUsage | null;
  /** Ephemeral provenance of the last reported usage; a harness/session switch invalidates context use. */
  tokenUsageOwner?: string;
  /** the chat's total tokens when its running turn started: the activity line counts the turn's from it */
  turnStartTokens?: number | null;
  error: string | null;
  /** `error` is why a read of the chat failed: the next read that succeeds takes it away */
  errorFromRead?: boolean;
  /** some turns shown were read from disk (the harness that reads them was down): the next read that succeeds replaces them */
  fromDisk?: boolean;
  /** retry banner, e.g. "Reconnecting… 2/5", or a harness retrying its failing provider */
  retry: string | null;
  settings?: { model?: string | null; effort?: string | null };
  /** a message held back while another app has the chat (design §07), sent when it lets go or the user says so */
  held: { text: string; attachments: Attachment[]; opts: Record<string, unknown> } | null;
  /** the user chose to continue here although another Claude app has the chat open */
  continueHere: boolean;
  /** Claude: user messages that can be rewound (file checkpoints) → the entry before each; unset for other harnesses */
  checkpoints?: Record<string, string | null>;
}

/** Which other app has a chat: Claude desktop, a terminal CLI, another Sage, a Codex client. */
export type ElsewhereApp = 'claude-desktop' | 'claude-cli' | 'sage' | 'codex' | 'other';

/**
 * Another app has the chat (design §07). `running`: it is writing a turn now. `hard`: Sage can't
 * write at all (Codex's writer lock); otherwise it can, but the other app's history goes stale.
 */
export interface Elsewhere {
  app: ElsewhereApp;
  running: boolean;
  hard: boolean;
}

export interface Attachment {
  kind: 'image' | 'file' | 'audio' | 'skill' | 'selection' | 'session' | 'computerHistory';
  path: string;
  name: string;
  /** Skill UI label; `name` remains the identifier sent to the harness. */
  displayName?: string;
  previewUrl?: string;
  /** Size of a pasted-text file, for its chip. */
  bytes?: number;
  mimeType?: string;
  durationMs?: number;
  /** Skill position in the composer's plain text. */
  textOffset?: number;
  /** Selected text, a referenced chat's conversation snapshot, or the shared Computer History block. */
  text?: string;
  /** Add-to-chat annotations keep their comment and source position in the draft. */
  annotation?: string;
  annotationId?: string;
  /** DOM anchor text can differ from the copied quote's rendered paragraph separators. */
  source?: { messageId: string; start: number; end: number; text?: string };
  /** A comment on diff lines (`annotation` is the comment, `text` the hunk), sent as a `# Diff comments:` entry. */
  diff?: DiffCommentRange;
  /** Lines quoted from a file (`text` is them as they were seen); `id` names the chip in the draft. */
  quote?: import('../fileQuotes.mjs').FileQuoteRange & { id?: string };
  /** Browser Annotate chip: the page its marked screenshot shows; `text` describes the marks (src/lib/pageAnnotations.ts). */
  pageUrl?: string;
}

export type PermissionMode = 'read-only' | 'default' | 'auto-review' | 'full-access';

/** An approval card's request; its method decides its params (harness/requestParams.ts). */
export type PendingRequest<M extends RequestMethod = RequestMethod> = RequestBody<M> & {
  id: number | string;
  threadId: string | null;
  receivedAt: number;
};

export interface Toast {
  id: number;
  text: string;
  kind?: 'info' | 'error' | 'success';
  action?: { label: string; run: () => void };
}

export interface Project {
  path: string;
  name: string;
  hidden?: boolean;
}

/** What new chats on one basic harness start with: a mode id and config option values by option id. */
export interface BasicDefaults {
  mode?: string;
  config?: Record<string, unknown>;
}

/** chat id -> the message at the top when it was left, and the latest one it had then (Open chats where you left off) */
export interface ReadingPlaces {
  readingPlaces: Record<string, { message: string; offset: number; last: string }>;
}

export interface Prefs {
  /** muted chats, projects and machines (shared/notifyMute.mjs) */
  notifyMuted?: import('../notifyMute.d.mts').NotifyMuted;
  /** the sound of each kind of notification, by 'needs', 'done' and 'failed' (electron/app/notifySounds.cjs); unset is the system's own */
  notifySounds?: import('../notifySound.d.mts').NotifySounds;
  model: string | null;
  effort: string | null;
  permission: PermissionMode;
  serviceTier: string | null;
  theme: 'system' | 'light' | 'dark';
  sendWith: 'enter' | 'cmdEnter';
  followUp: 'queue' | 'steer';
  /** Settings → General → Notifications; 'needed' is "Only when I'm needed" (approval, authorization, a goal stopped short). */
  notifyOnComplete: 'always' | 'unfocused' | 'needed' | 'never';
  /** Settings → General → Notifications: which kinds notify at all (electron/platform/notify.cjs KINDS); a missing key is on. */
  notifyKinds: Partial<Record<'turn' | 'approval' | 'scheduled' | 'goal' | 'auth' | 'computer', boolean>>;
  /** Quiet hours for notifications ("HH:MM", past midnight when end is earlier): banners and pushes wait, and a "needs you" is said once at the end. null: none. */
  notifyQuietHours: { start: string; end: string } | null;
  showReasoning: boolean;
  wrapCode: boolean;
  /** grey bars over mail, keys, names and the like, for screen sharing (shared/privateDetails.mjs) */
  hidePrivateDetails: boolean;
  defaultTerminal: 'bottom' | 'right';
  fontSize: number;
  codeFontSize: number;
  lineHeight: 'compact' | 'normal' | 'relaxed';
  chatWidth: 'normal' | 'wide' | 'full';
  /** Read aloud (session/readAloud.ts): its speed, and the system voice's id (null: the system's default) */
  readAloudRate: number;
  readAloudVoice: string | null;
  /** every app window's page zoom, in zoom levels (shared/zoom.mjs): View → Zoom In, Zoom Out, Actual Size */
  zoomLevel: number;
  /** the scheduler is off (Settings → General): on unless turned off, since a time runs once wherever it runs */
  schedulerOff: boolean;
  /** what an offer (a task the user named, to run in a new session or here) does: ask on its card, or answer for them (Settings → General) */
  newTaskPrompt: 'ask' | 'here' | 'new';
  /** archive chats inactive this many days (shared/autoArchive.mjs); null: Never (Settings → General) */
  autoArchiveDays: number | null;
  /** a chat opened again stands where it was left, when something new came since (view/useReadingPlace.ts) */
  reopenWhereLeft: boolean;
  /** a code review's findings are applied without a click in every chat (shared/reviewAutoFix.mjs; Settings → General) */
  autoApplyReviewFixes: boolean;
  /** compact a long Claude Code chat that sits idle shortly before its prompt cache expires (shared/cacheIdle.mjs; Settings → Claude Code → Advanced) */
  compactIdleChats: boolean;
  /** the chats whose idle-cache line (cold prompt cache on a long chat) the person dismissed: after three it is not shown again (src/lib/idleCacheHint.ts) */
  idleCacheDismissedIn: string[];
  /** resume on the same harness after its quota resets; on by default (Settings → General) */
  autoContinueOnLimit: boolean;
  /** switch to another harness when quota runs out; off until explicitly enabled (Settings → General) */
  autoSwitchHarnessOnLimit: boolean;
  /** what an automatic harness choice may be billed on: subscriptions only (the default), or pay per use after them (shared/limitPolicy.mjs) */
  autoSwitchBilling: 'subscription' | 'subscriptionThenPaid';
  /** Full access goes along when a chat switches by itself (usage limit, fallback order, Global Auto); off until the user turns it on (shared/limitPolicy.mjs, Settings → General) */
  keepFullAccessOnAutoSwitch: boolean;
  /** a chat whose agent can't answer goes on along fallbackChain; off until switched on (Settings → General, flag shared.fallback.chain) */
  fallbackOn: boolean;
  /** the user's fallback order: up to three agents or logins (shared/fallbackChain.mjs) */
  fallbackChain: { harness: string; account: string | null }[];
  projectlessFolder: string | null;
  openDestination: OpenApp;
  showInMenuBar: boolean;
  confirmClose: 'always' | 'shortcut' | 'never';
  fullViewDefault: boolean;
  /** the side pane's width share per group (lib/paneLayout.ts) */ paneWidths?: Partial<Record<'wide' | 'narrow', number>>;
  bottomPanelControl: boolean;
  /** the iOS Simulator and Android Emulator tools for chats (electron/capabilities/tools/simulatorTools.cjs; Settings → General) */
  simulatorIos: boolean;
  simulatorAndroid: boolean;
  accent: string | null;
  bgOverride: string | null;
  fgOverride: string | null;
  fontFamily: string | null;
  branchPrefix: string;
  /** Changes pane: the diff scope the user last picked, the default for the next pane */
  changesScope: 'turn' | 'uncommitted' | 'branch';
  /** Settings → Git: the Changes pane shows only the last turn's diff, never the repository's git state */
  changesLastTurnOnly: boolean;
  /** Changes pane options: Show whitespace (off: whitespace-only edits read as unchanged lines); on unless turned off */
  changesWhitespace?: boolean;
  /** the Changes pane leaves test files out */
  changesHideTests?: boolean;
  /** the Changes pane's last scope in each project (a commit is never kept) */
  changesScopeByProject?: Record<string, string>;
  /** the side pane's file views wrap long lines (their Word wrap button) */
  filesWrap?: boolean;
  /** the side pane's file views show who last changed each line (their Blame button); off while word wrap is on */
  filesBlame?: boolean;
  /** the Files pane's tree beside the open file: on its left (the default) or right */
  filesTreeSide?: 'left' | 'right';
  worktreeRoot: string | null;
  /** "Clean up worktrees by itself" (shared/worktreeRules.mjs), all off until turned on */
  worktreeRules?: import('../worktreeRules.mjs').WorktreeRules;
  /** the new-chat Worktree switch's last setting: later new chats start with it (as in Claude's desktop app; off at first) */
  worktreeDefault: boolean;
  autoDeleteWorktrees: boolean;
  /** archiving a chat in a managed worktree removes the worktree and deletes its branch, when every commit is pushed or on another branch and nothing is uncommitted (off at first) */
  deleteBranchOnArchive?: boolean;
  autoDeleteLimit: number;
  keybindings: Record<string, string | null>;
  pinnedProjects: string[];
  /** folders of Claude chats removed from Projects (their chats show in Recents), until added back */
  hiddenFolders: string[];
  /** machines whose chats the sidebar hides, by machine id; this Mac is 'this-mac' (src/lib/machineFilter.ts) */
  hiddenMachines?: string[];
  /** a saved project's mark by its id: an emoji, a colour or both (src/lib/projectMarks.ts) */
  projectMarks?: Record<string, { emoji?: string; color?: string }>;
  /** display names for those folder groups, by path (Claude has no project list to rename them in) */
  folderNames: Record<string, string>;
  /** the folder the last chat started on each machine ran in, by machine id: picking the machine for a new chat starts there again */
  hostFolders: Record<string, string>;
  /** the colour given to a connection, by Host machine id (`ssh:<destination>` for a saved ssh target): a token of shared/connectionColors.mjs */
  connectionColors: Record<string, string>;
  /** the identity file chosen for an ssh target, by its saved destination (Settings › Connections › SSH and Add a machine) */
  sshIdentities: Record<string, string>;
  /** the agent, model and effort the last chat started on each machine used, by machine id: a new chat there starts on them while the machine still offers them */
  hostPicks: Record<string, { agent: string; model?: string; effort?: string | null }>;
  /** models starred in the model picker (src/harness/modelSearch.ts favoriteKey), shared by every chat */
  modelFavorites: string[];
  /** the last machine chosen in Run on for a new chat, or null for this computer */
  lastNewChatHost: { id: string; name: string } | null;
  /** Settings' choice of where new chats start: `local` is this computer; null follows the last Run on choice */
  newChatMachine: { id: string; name: string } | null;
  /** realtime voice for voice mode */
  voice: string;
  /** the one-time confirmation for voice starting a Codex chat from another harness was answered */
  /** register ⌥Space globally for Mini */
  miniShortcut: boolean;
  hideFullAccessBanner: boolean;
  micDeviceId: string | null;
  dictationLanguage: string;
  /** the interface's language: a tag from shared/i18n/languages.mjs, or 'system' to follow the OS */
  interfaceLanguage: string;
  /** null until first use: people who already dictated keep ChatGPT, new users get this Mac (see currentDictationEngine) */
  dictationEngine: 'local' | 'chatgpt' | 'credits' | null;
  /** words and names dictation writes as given (shared/dictationWords.mjs) */
  dictationVocabulary: import('../dictationWords.mjs').VocabularyEntry[];
  /** how long a silence ends a dictation, 0: never */
  dictationSilenceMs: number;
  /** the chat's own agent tidies the text of a dictation */
  dictationCleanup: boolean;
  localUrlDestination: 'in-app' | 'default';
  /** where a link to a site that is not on this Mac opens; absent: in the app */
  webLinkDestination?: 'in-app' | 'default';
  browserFullUrl: boolean;
  /** record each turn's built-in browser steps (frames, actions, network, console) for Replay on the turn; main reads it (turnTraces.cjs) */
  browserTurnTrace: boolean;
  /** where the built-in browser keeps a chat's cookies and site data: one shared profile, or each chat its own (cleared when the chat ends) */
  browserStorage: 'shared' | 'session';
  /** the pane's offer to import bookmarks, history and sign-ins from another browser: still asking, never again, or done (something was imported) */
  browserImportPrompt: 'pending' | 'dismissed' | 'done';
  /** how many times the offer was put off with "Not now", and when it may come back (ms since the epoch) */
  browserImportSnoozes: number;
  browserImportSnoozeUntil: number;
  /** which browser agents prefer: the built-in one or the user's Chrome (through MoPilot's extension where it serves Chrome, else the Playwright Extension) */
  browserChannel: 'builtin' | 'chrome';
  /** Claude Code chats use Claude in Chrome instead of MoPilot's extension (main reads it at each session start) */
  claudeInChrome: boolean;
  /** Chrome profile directory for Your Chrome ('' = the last used profile with the extension) */
  chromeProfileDir: string;
  downloadsDir: string | null;
  askWhereToSave: boolean;
  themePreset: string | null;
  voiceHotkey: string | null;
  importSync: boolean;
  visibleEfforts: string[] | null;
  sshHosts: string[];
  sidebarOrganize: 'project' | 'list' | 'machine';
  /** Project sorting is independent of chat sorting; newest activity comes first by default. */
  projectSort: 'custom' | 'updated' | 'name';
  /** Discovered folder groups remain visible after their last chat is archived. */
  sidebarFolders: string[];
  /** chats follow their last activity by default (`updated`), as Claude Code's Last activity; `created` keeps creation order, `manual` follows drags */
  chatSort: 'updated' | 'created' | 'manual';
  sidebarWidth?: number;
  /** the width of MoMo's own rail in its shell (`momo.shell`), saved as the sidebar's is */
  momoRailWidth?: number;
  /** the rail hidden by its toggle or Cmd/Ctrl+B */
  momoRailHidden?: boolean;
  /** the session rail's sections, as Claude Desktop's: whether each starts open in a new chat, and those hidden (store/railSections.ts) */
  railSections?: { startsOpen?: Record<string, boolean>; hidden?: string[]; order?: string[] };
  /** each chat's own folds of those sections, the most recent chats only */
  railFolds?: Record<string, { collapsed: string[]; expanded: string[] }>;
  /** the shell's side pane: its width and the panel left open ('tasks', 'files' or 'sessions') */
  momoPaneWidth?: number;
  momoPane?: 'tasks' | 'files' | 'sessions' | null;
  /** Manual project/folder order, keyed by saved id or folder path. */
  sidebarProjectOrder?: string[];
  /** each sidebar chat row shows the icon of the harness it last ran on */
  showChatHarness: boolean;
  /** Manual thread ids per project/folder, or @recents, @list and @pinned. */
  chatOrder: Record<string, string[]>;
  sidebarSections: { id: string; name: string }[];
  projectSection: Record<string, string>;
  importedSources: string[];
  /**
   * The harness new chats start on: 'codex', 'claude' or 'acp:<id>'. Existing chats keep their own. Read it only
   * through resolveDefaultHarness (src/harness/defaultHarness.ts), which says when it can't run and what runs instead.
   */
  defaultHarness: HarnessKind;
  /**
   * What new chats start with (src/store/newChatStart.ts): 'last' the harness, model and effort last used (a message
   * sent, or a pick), 'default' the saved default harness and newChatDefault's model and effort.
   */
  newChatStart: 'last' | 'default';
  /** Auto for new chats: 'harness' routes each turn's model and effort, 'global' also the harness (electron/autoRoute); null: by hand. */
  autoRouteNewChats?: 'harness' | 'global' | null;
  /** How much Global Auto weighs price against predicted success (shared/autoRoute.mjs COST_WEIGHT); absent: medium. */
  autoRouteCost?: 'low' | 'medium' | 'high';
  /** An Auto chat runs on a signed-in subscription login rather than pay-per-use billing (shared/autoRoute.mjs prefersSubscription); absent: on. */
  autoPreferSubscription?: boolean;
  /** The user's own model per router tier, by harness family ('claude', 'codex', 'acp'); a tier left out uses Auto's ladder. */
  autoRouteTiers?: Partial<Record<string, Partial<Record<'C0' | 'C1' | 'C2' | 'C3', string>>>>;
  /** The harness a message was last sent on (or picked for a new chat); 'last' new chats start on it. */
  lastHarness: HarnessKind | null;
  /** The fixed model and effort 'default' new chats start with, while `harness` is still defaultHarness. */
  newChatDefault: { harness: HarnessKind; model: string | null; effort: string | null } | null;
  /** Claude Code model / effort / fast (Codex keeps using model, effort, serviceTier) */
  claudeSelection: Selection;
  /** a path the user gave for a basic harness's binary, by harness id (Settings → Other harnesses) */
  acpBins: Record<string, string>;
  /** the user's own terminal-mode agents: any CLI, run as typed in a chat's terminal (shared/terminalAgents.mjs) */
  terminalAgents: { id: string; label: string; command: string }[];
  /** At app startup, prefer the highest detected CLI version for unpinned local harnesses. */
  preferHighestCli: boolean;
  /** by basic harness id: the mode and config option values (model, effort, …) new chats on it start with */
  basicDefaults: Record<string, BasicDefaults>;
  /**
   * by basic harness id: whether MoPilot's chats on it load the MCP servers in the harness's own settings, and the
   * ones turned off (electron/harness/acp/ownMcp.cjs); the user's own settings are never changed
   */
  acpMcp: Record<string, { load?: boolean; off?: string[] }>;
  /** user-chosen claude binary (Settings → Claude Code) */
  claudeBin: string | null;
  /**
   * per harness: ask before moving to paid access once every subscription has run out ("Ask to use paid access"
   * rather than "Stop"); unset follows its auto-switch (shared/switch.mjs limitChoice)
   */
  limitAsk: Partial<Record<HarnessId, boolean>>;
  /** download and stage updates in the background */
  autoUpdate: boolean;
  updateChannel: 'stable' | 'beta' | 'dogfood';
  /** own upkeep: agent updates (unset: remind), the version the picker last noted, the suggested next message */
  agentUpdates?: Record<string, 'auto' | 'off'>;
  agentUpdateSeen?: Record<string, string | null>;
  nextStepSuggestions?: 'all' | 'off';
  /** share usage data (analytics, crash reports, prompts) with MoPilot; null = legacy unset choice (defaults on) */
  shareUsageData: boolean | null;
  /** the local request log (electron/ledger): one line per model request, no content; off writes nothing */
  requestLog: boolean;
  /** the person's own list prices, US dollars per million tokens by model id (src/lib/modelPrices.ts) */
  modelPrices?: Record<string, { input: number; output: number; cacheRead?: number; cacheWrite?: number }>;
  /** the welcome page was finished with Continue; main settles it before any window boots (chats.cjs settleWelcome) */
  welcomeDone: boolean;
  /** the defaults the saved prefs were written under (see defaultsPatch) */
  prefsVersion: number;
}

export type { ChatGoal, ChatGoalStatus, GoalStopReason } from './chatGoal';
