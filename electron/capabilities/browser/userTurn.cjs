// The user's turn on a browser tab (browser_request_signin, #1834): the agent hands the tab over and its call returns at once, so its turn
// ends, as Claude in Chrome's and the Codex browser's hand-offs do. The hold outlives the turn: agent input to the tab stays paused until the
// user clicks "Done, continue" (which sends "Done on <site>" into the chat through its current harness), replies, presses Stop, closes the
// tab, switches harness, archives or deletes the chat. Nothing waits on the hold, so no turn is ever left running on it.
// It holds a tab of any browser host main has (browserHostList.cjs: the in-app browser, the Hosts', the user's Chrome), found from one list.
const { ToolError } = require('../contract/registry.cjs');
const { originOf } = require('./origins.cjs');
const { oneLine, withTimeout } = require('./hostUtil.cjs');
const { PROBE_MS, CREDENTIAL_FIELD, credentialFieldIn } = require('./credentialProbe.cjs');
const { doneOn } = require('../../../shared/doneContinue.mjs');
const { isIdentityProvider } = require('../../../shared/browser.mjs');
const { addHook, addGuard } = require('../../session/hookChain.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { noteHandoff, settleStale } = require('./handoffNotes.cjs');
const { browserHostEntries } = require('./browserHostList.cjs');
const { needsOpen, raiseNeed, settleNeed } = require('../../session/needsYou.cjs');
const { RUNS_ELSEWHERE } = require('../../session/contract/reconcile.cjs');
const { takeDrafts } = require('./chromeTabDrafts.cjs');

/** @typedef {InstanceType<typeof import('./host.cjs').BrowserTabs>} BrowserTabs */
/** @typedef {import('./host.cjs').Tab} Tab */
/** @typedef {'done' | 'cancelled' | 'replied' | 'stopped' | 'switched' | 'moved' | 'closed' | 'deleted'} HandoffEnd */

/** Main's wiring (installUserTurns): "Done, continue" on a browser host sends through the chats of the app whose host it is, none for another. */
const wirings = new Set();
/**
 * Every browser host of an app: its one list (browserHostList.cjs), read when needed: the hosts start after the sessions.
 * @param {any} live
 * @returns {BrowserTabs[]}
 */
function hostsOf(live) {
  try {
    return browserHostEntries(live).map(([, tabs]) => tabs);
  } catch (error) {
    // a host that is closing lists none: its tabs' own ends end their holds
    noteIgnored("list the app's browser hosts", error);
    return [];
  }
}
/** The wiring of the app whose browser host `host` is, none for another host. */
const wiringOf = (/** @type {any} */ host) => [...wirings].find((w) => hostsOf(w).includes(host));
/** The chat store of the app whose browser host `host` is, where hand-off lines go (handoffNotes.cjs); none for another host. */
const chatsOf = (/** @type {any} */ host) => wiringOf(host)?.chats;
/** Each chat's sign-in the agent asked for in chat on the user's Chrome (no tab to hold there), until the user answers. */
const chromeAsks = new Map();
/** Each line's own number: two hand-offs in one millisecond are two lines (handoffNotes.cjs rewrites a line by its id). */
let noteSeq = 0;

/** The site a hand-off names: the page's host. A page without one (a local file) is "this page": its address stays out of notices and off the phone. */
const siteOf = (/** @type {Tab} */ tab) => {
  const origin = originOf(tab.url);
  return origin ? new URL(origin).host : 'this page';
};

/** How long the tab may take to attach: a turn's first command does that, and in the user's Chrome it goes through the extension. */
const ATTACH_MS = 5000;

/** Attaches the tab; false when it can't, or takes longer than ATTACH_MS. */
const attached = (/** @type {Tab} */ tab) =>
  withTimeout(
    tab.attach().then(
      () => true,
      (/** @type {unknown} */ error) => {
        noteIgnored('attach to a page handed to the user', error);
        return false;
      },
    ),
    ATTACH_MS,
    () => false,
  );

/**
 * Whether the tab's page really asks for a credential, so the pane says "Sign in to <site>" rather than "Your turn on <site>": an identity
 * provider's page, or one with a password or one-time-code field. A page that can't be read counts as not asking. Throws once `signal` says
 * the call was stopped: Stop ends the chat's hand-offs, so none may follow it.
 * @param {Tab} tab
 * @param {AbortSignal | null} [signal]
 */
async function asksForCredential(tab, signal = null) {
  // attached first: that is not the page's time, and a tab knows its frames only once it is. The page and each frame with its own
  // session (another site's sign-in widget) are read: any field is a sign-in
  const asks =
    isIdentityProvider(tab.url) || ((await attached(tab)) && (await credentialFieldIn(tab, { ms: PROBE_MS, unreadable: false })));
  signal?.throwIfAborted();
  return asks;
}

/**
 * Hands `tab` to the user. Returns at once; the hold ends by endHandoff.
 * @param {BrowserTabs} host
 * @param {Tab} tab
 * @param {{ reason?: string, credential?: boolean }} [o]
 */
function handOver(host, tab, { reason = '', credential = false } = {}) {
  // it closed while the call read its page: its close ends a hold, and it has been
  if (tab.closed || tab.backend.isDestroyed()) throw new ToolError(`Tab ${tab.id} was closed.`, 'tab_closed');
  if (tab.signin) throw new ToolError(`${tab.id} is already the user's turn.`, 'busy');
  tab.signinMoved = '';
  const since = Date.now();
  tab.signin = {
    reason: oneLine(reason, 200),
    since,
    credential: !!credential,
    site: siteOf(tab),
    // the user's Chrome says so in the chat's line; the in-app browser's hand-off is "on your Mac"
    ...(host.where === 'chrome' ? { where: 'chrome' } : {}),
    noteId: `handoff-${tab.id}-${since}-${++noteSeq}`,
  };
  // the chat's line for every surface, phones included: "Finish signing in to <site> on your Mac"
  noteHandoff(chatsOf(host), tab.chatId, tab.signin.noteId, tab.signin);
  // the same "needs you" an approval raises: the turn ends at once and would look finished
  raiseNeed(wiringOf(host), tab.chatId, `mac-signin:${tab.id}`, tab.signin);
  tab.mark = tab.mark || 'handoff';
  // its favicon carries the hand-off until the user sees the tab
  host.o.cursor?.clear(tab, 'handoff');
  try {
    host.o.select(tab);
  } catch (error) {
    // the tab may have closed meanwhile: its close ends the hold
    noteIgnored('show the tab handed to the user', error);
  }
  host.emit(tab.chatId);
}

/**
 * Ends `tab`'s hold, if it has one. Done tells the agent through its next browser result too; a move to the user's Chrome leaves the
 * agent's note there. Returns the hold that ended, or null.
 * @param {BrowserTabs} host
 * @param {Tab} tab
 * @param {HandoffEnd} how
 */
function endHandoff(host, tab, how) {
  const hold = tab.signin;
  if (!hold) return null;
  tab.signin = null;
  noteHandoff(chatsOf(host), tab.chatId, hold.noteId, hold, how);
  settleNeed(wiringOf(host), tab.chatId, `mac-signin:${tab.id}`);
  if (how === 'done') host.change(tab.chatId, `user_done ${tab.id}: the user finished on ${hold.site}; read the page again`);
  if (how === 'moved' && tab.signinMoved) host.change(tab.chatId, tab.signinMoved);
  host.emit(tab.chatId);
  return hold;
}

/**
 * Ends every hold of a chat (the user replied, pressed Stop or switched harness); returns how many ended.
 * @param {BrowserTabs} host
 * @param {string} chatId
 * @param {HandoffEnd} how
 */
function endHandoffs(host, chatId, how) {
  let n = 0;
  for (const t of host.list(chatId)) if (endHandoff(host, t, how)) n++;
  return n;
}

/**
 * "Done, continue" (done) or giving up (not done) on a chat's held tab: `tabId` names it, or null for whichever holds. Done sends
 * "Done on <site>" into the chat (through the app's wiring and the chat's current harness; queued behind a turn that still runs). False when none holds.
 * @param {BrowserTabs} host
 * @param {string} chatId
 * @param {string | null} tabId
 * @param {boolean} done
 */
async function handoffDone(host, chatId, tabId, done) {
  const t = host.list(chatId).find((x) => x.signin && (!tabId || x.id === tabId));
  if (!t) return false;
  const hold = endHandoff(host, t, done ? 'done' : 'cancelled');
  const live = wiringOf(host);
  if (done && hold && live) await resumeChat(live)(chatId, doneOn(hold.site));
  return true;
}

/**
 * The user took a chat's hand-off to their Chrome (browser/handoff.cjs): the held tab on the handed-off page (its own page or its popup's
 * opener, `wcId`; every tab of the chat when no page is named) ends its hold, and the agent's next result carries `note`, which says where
 * it continues. False when none holds.
 * @param {BrowserTabs} host
 */
function handoffMoved(host, chatId, note, /** @type {number | null | undefined} */ wcId = null) {
  const onPage = (/** @type {Tab} */ t) => wcId == null || t.backend.id === wcId || t.root?.backend.id === wcId;
  const held = host.list(chatId).filter((x) => x.signin && onPage(x));
  for (const t of held) {
    t.signinMoved = note;
    endHandoff(host, t, 'moved');
  }
  return held.length > 0;
}

/** The refusal of an agent call on a held tab. */
const heldError = (/** @type {Tab} */ tab) =>
  new ToolError(`It is the user's turn on ${tab.id}, so agent input to it is paused. Use another tab, or end your turn.`, 'signin_pending');

/**
 * Wires the hand-offs to main's chat controller, which every harness's turns go through with or without a window: user input on its way to
 * the harness (a new turn or a steer, Done's own message included) means the user replied; Stop, or a harness switch picked for the chat
 * (its session's pendingSwitch), ends the hand-off too. Input only queued behind a running turn leaves the tab the user's until it is sent.
 * "Done, continue" sends through it from then on. The browser host is read when needed (it starts after the sessions).
 * @param {{ controller: any, peerRuntime?: any, browserTabs?: BrowserTabs | null, hostTabs?: any, chromeRelay?: any, chatDeletion?: any, chats?: any, controllerPlans?: any }} live
 */
function installUserTurns(live) {
  const end = (/** @type {string} */ chatId, /** @type {HandoffEnd} */ how) => {
    const ask = chromeAsks.get(chatId);
    if (ask) {
      chromeAsks.delete(chatId);
      noteHandoff(live.chats, chatId, ask.noteId, ask, how);
    }
    // every host: one that fails (closing) leaves the others' holds to end
    for (const host of hostsOf(live))
      try {
        host.endHandoffs(chatId, how);
      } catch (error) {
        // the browser host may be closing: a tab that went ends its own hand-off
        noteIgnored("end a chat's browser hand-off", error);
      }
  };
  const { controller } = live;
  // a deleted chat's holds end with it (its tabs in the user's Chrome are let go by the host's own idle timer)
  if (live.chatDeletion) addHook(live.chatDeletion, 'onDeleted', (/** @type {{ chatId: string }} */ r) => end(r.chatId, 'deleted'));
  addGuard(controller, 'beforeDispatch', async (/** @type {{ chatId: string, item: any }} */ { chatId, item }) => {
    if (item?.opts?.human) end(chatId, 'replied');
    // the Chrome tabs a message names as the chat's must still be, whoever wrote it (chromeTabRequest.cjs)
    const hosts = /** @type {any[]} */ (item?.text ? hostsOf(live) : []);
    for (const { shares } of hosts.filter((host) => host.shares))
      try {
        // the user may have picked them before this message started the chat
        if (item.opts?.human) await takeDrafts(live, shares, chatId, item.text);
        shares.sent(chatId, item);
      } catch (error) {
        // the message goes as it was written: a tool refuses a tab the chat does not have
        noteIgnored('check the Chrome tabs a message names', error);
      }
  });
  addHook(controller, 'onDispatchResult', (/** @type {{ chatId: string, item: any, result: any }} */ { chatId, item, result }) => {
    for (const host of hostsOf(live)) /** @type {any} */ (host).shares?.settled(chatId, item, result?.started === true);
  });
  // a message queued behind the running turn is delivered when the turn ends: a call that waits in it for the user to share a tab
  // (chromeTabRequest.cjs) would hold their own message back, so it stops waiting now
  addHook(controller, 'onQueued', (/** @type {string} */ chatId, /** @type {any} */ item) => {
    if (item?.opts?.human) for (const host of hostsOf(live)) /** @type {any} */ (host).shares?.end(chatId, 'replied');
  });
  addHook(controller, 'onStopped', (/** @type {string} */ chatId) => end(chatId, 'stopped'));
  addHook(controller.state, 'publish', (/** @type {{ chatId: string, patch?: Record<string, unknown> }} */ p) => {
    if (p?.patch?.pendingSwitch) end(p.chatId, 'switched');
  });
  // a chat's approvals settling (a turn's end or start) withdraws its "needs you"; a hand-off still waiting on the user keeps its own
  const retract = controller.retract;
  if (typeof retract === 'function')
    controller.retract = (/** @type {string} */ chatId) => (needsOpen(live, chatId) ? undefined : retract.call(controller, chatId));
  wirings.add(live);
  // a hand-off line left open by the app's last run waits on nothing now
  settleStale(live.chats);
}

/**
 * On the user's Chrome the agent can't hand a tab over (browser_request_credentials refuses there): it asks the user in chat, and the
 * chat's line says to finish signing in on the Mac until the user replies, presses Stop or the chat switches harness.
 * @param {string} chatId
 * @param {string | null | undefined} site where the sign-in is (the Chrome route's name when no page is known); none: not the Chrome route
 * @param {string} [reason]
 * @returns {string | null | undefined} `site`, for the caller's route check
 */
function askedInChrome(chatId, site, reason = '') {
  const live = [...wirings].at(-1);
  if (!site || !live?.chats || chromeAsks.has(chatId)) return site;
  const since = Date.now();
  const ask = { site, reason: oneLine(reason, 200), credential: true, since, noteId: `handoff-chrome-${chatId}-${since}-${++noteSeq}` };
  if (noteHandoff(live.chats, chatId, ask.noteId, ask)) {
    chromeAsks.set(chatId, ask);
    // this route raises no hold and no notice: a snoozed chat that asks for the sign-in comes back here
    live.attention?.wake(chatId, 'approval');
  }
  return site;
}

/**
 * What "Done, continue" sends: the user's own message, through the chat's current harness like any send (queued while a turn runs).
 * @param {{ controller: any, peerRuntime?: any }} live
 */
const resumeChat = (live) => (/** @type {string} */ chatId, /** @type {string} */ text) => {
  // a chat another app is running keeps what is typed until it lets go (the window's hold): never send past it from here
  if (live.controller.state?.get(chatId)?.runningElsewhere) throw new Error(RUNS_ELSEWHERE);
  const item = { text, attachments: [], opts: { human: true } };
  return live.controller.send(chatId, live.peerRuntime ? live.peerRuntime.userTurn(chatId, item) : item, null, true);
};

const { HANDOFF_CONTINUES } = require('../../../shared/doneContinue.mjs');

module.exports = {
  wiringOf,
  chatsOf,
  PROBE_MS,
  HANDOFF_CONTINUES,
  installUserTurns,
  askedInChrome,
  resumeChat,
  ATTACH_MS,
  asksForCredential,
  handOver,
  endHandoff,
  endHandoffs,
  handoffDone,
  handoffMoved,
  heldError,
  siteOf,
  CREDENTIAL_FIELD,
};
