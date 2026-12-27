// What the menu-bar item says about the chats and the plans: reads the session store, the waiting cards and the usage readers, answers and stops from its rows, and redraws the item only when a row changes.
const { isEnabled } = require('../platform/flags.cjs');
const { clock } = require('../platform/ports/clock.cjs');
const { HARNESS_LABEL } = require('../../shared/handoff.mjs');
const { quickAnswerOf } = require('../../shared/quickAnswer.mjs');
const { cardOf } = require('../capabilities/browser/chromePanelCards.cjs');
const { versionOf } = require('../capabilities/browser/chromePanelEpoch.cjs');
const { folderRules } = require('./lockScreenFolder.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { appChatTitles } = require('./chatTitles.cjs');
const { masked } = require('../platform/hidePrivate.cjs');
const { menuStatusItems } = require('./menuStatusItems.cjs');

const FLAG = 'app.menuStatus';
/** A burst of session changes redraws the item once. */
const SETTLE_MS = 250;
/** How often usage is asked for; the readers' own schedule decides whether anything is read (identity/contract/usageRefresh.cjs). */
const USAGE_MS = 60_000;
/** How far down the sidebar's list a chat's name is looked for, and how often that list is read for names. */
const RECENT = 200;
const LIST_MS = 5_000;
/** An agent titles a new chat a few seconds in: an unnamed one is asked about again after these, then once a LAST_RETRY_MS. */
const RETRY_MS = [LIST_MS, 15_000, 45_000];
const LAST_RETRY_MS = 5 * 60_000;
/** The patches that move a chat between the sections; a turn's streaming changes none of them. */
const MOVES = ['turn', 'activeTurn', 'approvals', 'questions'];

/**
 * A chat's name as the sidebar lists it (an agent's own title included), else the one its sessions were given. The list is
 * read at most once a LIST_MS, however many chats are unnamed.
 */
function sidebarNames(/** @type {any} */ live) {
  /** @type {{ at: number, list: Promise<{ id: string, title?: string }[]> } | null} */
  let read = null;
  return async (/** @type {string} */ chatId) => {
    if (!read || clock.now() - read.at >= LIST_MS) read = { at: clock.now(), list: live.chromePanel.o.recent(RECENT, false) };
    return (await read.list).find((c) => c.id === chatId)?.title || appChatTitles(live).nameOf(chatId);
  };
}

/**
 * @param {object} o
 * @param {any} o.live main's late-bound services: controller, chromePanel, chats, codex
 * @param {() => void} o.redraw redraws the menu-bar item (electron/app/menu.cjs), which asks back for `items`
 * @param {(command: string, ...args: unknown[]) => Promise<unknown>} o.command a command to the main window, opened if need be
 * @param {() => void} o.openApp
 * @param {import('./menuStatusItems.cjs').T} o.t
 * @param {() => boolean} [o.enabled]
 * @param {(chatId: string) => Promise<string | null>} [o.readName]
 * @param {(chatId: string) => Promise<string | null>} [o.cwdOf] the chat's folder: commands are judged against it
 */
function createMenuStatus({
  live,
  redraw,
  command,
  openApp,
  t,
  enabled = () => isEnabled(FLAG),
  readName = sidebarNames(live),
  cwdOf = (chatId) => live.chromePanel.o.cwdOf(chatId),
}) {
  /** @type {import('./menuStatusItems.cjs').UsageAccount[]} */
  let usage = [];
  /** @type {Map<string, string>} names read for chats main held none for */
  const names = new Map();
  /** @type {Map<string, { at: number, tries: number }>} when each unnamed chat was last asked about */
  const asked = new Map();
  /** @type {Set<ReturnType<typeof clock.setTimeout>>} the redraws that will ask again */
  const retries = new Set();
  /** @type {Map<string, { version: string, rules?: import('../../shared/lockScreenHold.mjs').Folder }>} each waiting chat's folder, read for its first card */
  const folders = new Map();
  /** what the item shows now, without its actions */
  let drawn = '';
  /** @type {ReturnType<typeof clock.setTimeout> | null} */
  let settling = null;
  /** @type {ReturnType<typeof clock.setInterval> | null} */
  let timer = null;
  /** @type {(() => void) | null} */
  let offCalls = null;
  /** @type {object | null} the session store whose patches are heard */
  let heard = null;
  let reading = false;
  /** the switch as the item was last drawn with it */
  let drawnOn = enabled();

  const ops = () => live.chromePanel?.o;
  const report = (/** @type {string} */ what) => (/** @type {unknown} */ error) => noteIgnored(what, error);

  const openChat = (/** @type {string} */ chatId) => void command('open-chat', chatId).catch(report('open a chat from the menu-bar item'));

  function titleOf(/** @type {string} */ chatId) {
    const known = live.controller.chatTitle(chatId) || live.codex?.chatName?.(chatId) || names.get(chatId);
    if (known) return masked(known);
    ask(chatId);
    return t('Untitled chat');
  }

  /** Reads an unnamed chat's name when it is due, and comes back for it while it has none. */
  function ask(/** @type {string} */ chatId) {
    const before = asked.get(chatId);
    if (before && clock.now() - before.at < (RETRY_MS[before.tries - 1] ?? LAST_RETRY_MS)) return;
    const tries = (before?.tries ?? 0) + 1;
    asked.set(chatId, { at: clock.now(), tries });
    readName(chatId)
      .then((name) => {
        if (!name) return again(tries);
        names.set(chatId, name);
        check();
      })
      .catch((error) => {
        noteIgnored('read a chat name for the menu-bar item', error);
        again(tries);
      });
  }

  /** Looks again once the next try is due; after the quick ones, the item's own tick does. */
  function again(/** @type {number} */ tries) {
    const wait = RETRY_MS[tries - 1];
    if (!timer || wait === undefined) return;
    const due = clock.setTimeout(() => {
      retries.delete(due);
      check();
    }, wait);
    /** @type {any} */ (due).unref?.();
    retries.add(due);
  }

  const readFolder = async (/** @type {string} */ chatId) => folderRules(await cwdOf(chatId));

  /** The folder as read for this card, or none while it is being read: the row is redrawn once it is. */
  function folderFor(/** @type {string} */ chatId, /** @type {string} */ version) {
    const known = folders.get(chatId);
    if (known?.version === version) return known.rules;
    const entry = /** @type {NonNullable<typeof known>} */ ({ version });
    folders.set(chatId, entry);
    readFolder(chatId)
      .then((rules) => {
        entry.rules = rules;
        check();
      })
      .catch(report("read a chat's folder for the menu-bar item"));
    return undefined;
  }

  /** The inline answer of the chat's first waiting approval, bound to the request as it is now. */
  function quickOf(/** @type {string} */ chatId) {
    const state = live.controller.state;
    const approval = state.get(chatId).approvals[0];
    if (!approval) return null;
    const version = versionOf(state, chatId, approval);
    const found = quickAnswerOf(approval, cardOf(approval, ''), folderFor(chatId, version));
    if (!found) return null;
    const send = (/** @type {string} */ choice) => ops()?.answer({ chatId, approvalId: approval.id, choice, version });
    const answer = (/** @type {() => unknown} */ act) => () => {
      Promise.resolve()
        .then(act)
        // gone, already answered or no longer allowed from here: the chat says what became of it
        .then((taken) => {
          if (!taken) openChat(chatId);
        })
        .catch((error) => {
          noteIgnored('answer a card from the menu-bar item', error);
          openChat(chatId);
        });
    };
    return {
      version,
      command: found.command,
      folder: found.folder,
      // judged again against the folder as it is at the click: a file named may have become a link out of it since the row was drawn
      allow: answer(async () => quickAnswerOf(approval, cardOf(approval, ''), await readFolder(chatId)) && send(found.allow)),
      deny: answer(() => send(found.deny)),
    };
  }

  /** Stops the turn that was running when the row was drawn, never a later one; none for a turn with no name to tell it by. */
  function stopper(/** @type {string} */ chatId) {
    const turn = live.controller.state.get(chatId).activeTurn?.id;
    if (!turn) return null;
    return () => {
      const now = live.controller.state.get(chatId);
      if (now.turn !== 'running' || now.activeTurn?.id !== turn) return;
      Promise.resolve(ops()?.stop(chatId)).catch(report('stop a chat from the menu-bar item'));
    };
  }

  function chats() {
    /** @type {import('./menuStatusItems.cjs').NeedsRow[]} */
    const needs = [];
    /** @type {import('./menuStatusItems.cjs').RunningRow[]} */
    const running = [];
    const panel = ops();
    if (!panel) return { needs, running };
    for (const chatId of live.controller.state.all()) {
      const s = live.controller.state.get(chatId);
      // a tab handed to the user outlives the turn that handed it over
      const handoffs = panel.waitingCards(chatId).length;
      const waiting = s.turn === 'awaitingUser' || s.approvals.length || s.questions.length || handoffs;
      // MoMo's chats and ones main no longer knows stay out
      if ((!waiting && s.turn !== 'running') || !panel.reachable(chatId)) continue;
      if (waiting) needs.push({ chatId, title: titleOf(chatId), quick: quickOf(chatId) });
      else running.push({ chatId, title: titleOf(chatId), turn: s.activeTurn?.id ?? '', stop: stopper(chatId) });
    }
    return { needs, running };
  }

  function build() {
    return menuStatusItems({
      ...chats(),
      usage,
      nameOf: (harness, a) => HARNESS_LABEL[/** @type {'claude' | 'codex'} */ (harness)] ?? a.label,
      openChat,
      openUsage: () => void command('settings', 'harnesses').catch(report('open the accounts from the menu-bar item')),
      openApp,
      now: clock.now(),
      t,
    });
  }

  const shape = (/** @type {Electron.MenuItemConstructorOptions[]} */ items) => JSON.stringify(items);

  /** The rows, or none when they cannot be read: the item is the way back into the app, so it is never lost over them. */
  function rows() {
    if (!enabled() || !live.controller) return [];
    try {
      return build();
    } catch (error) {
      noteIgnored('list chats and usage in the menu-bar item', error);
      return [];
    }
  }

  /** The rows for the item as it is redrawn; none while the switch is off. */
  function items() {
    drawnOn = enabled();
    const built = rows();
    drawn = shape(built);
    return built;
  }

  /** Redraw when a row's words changed. */
  function check() {
    if (!timer) return;
    if (shape(rows()) !== drawn) redraw();
  }

  function settle() {
    if (!timer || settling) return;
    settling = clock.setTimeout(() => {
      settling = null;
      check();
    }, SETTLE_MS);
    /** @type {any} */ (settling).unref?.();
  }

  async function readUsage() {
    if (reading || !enabled() || !ops()) return;
    reading = true;
    try {
      usage = (await ops().usage({ background: true })).accounts;
    } catch (error) {
      // an account changing mid-read: the last whole answer stays until the next tick
      noteIgnored('read plan usage for the menu-bar item', error);
    } finally {
      reading = false;
    }
    check();
  }

  /** Listen to the session store and the panel, once each is up. */
  function attach() {
    const store = live.controller?.state;
    if (store && heard !== store) {
      heard = store;
      const publish = store.publish;
      // after the app's own publisher (app/sessions.cjs), and left in place: `hear` drops what comes while nothing is watched
      store.publish = (/** @type {{ chatId: string, rev: number, patch: Record<string, unknown> }} */ p) => {
        publish(p);
        hear(p);
      };
    }
    // the login sheets and in-app hand-offs change with a call or a tab, not with a session patch
    if (timer) offCalls ??= ops()?.onCallChange(settle) ?? null;
  }

  function hear(/** @type {{ patch: Record<string, unknown> }} */ { patch }) {
    if (!timer || !MOVES.some((key) => Object.hasOwn(patch, key))) return;
    settle();
    // a turn that ended spent some of the plan: ask, and the schedule says whether to read
    if (patch.turn === 'idle') void readUsage();
  }

  function tick() {
    attach();
    void readUsage();
    check();
  }

  function stopWatching() {
    if (timer) clock.clearInterval(timer);
    if (settling) clock.clearTimeout(settling);
    offCalls?.();
    for (const due of retries) clock.clearTimeout(due);
    retries.clear();
    folders.clear();
    timer = settling = offCalls = null;
    drawn = '';
  }

  return {
    items,
    /** The menu-bar item came up or went away: nothing is watched or read without it. @param {boolean} shown */
    watch(shown) {
      if (!shown || !enabled()) return stopWatching();
      const started = !timer;
      if (started) {
        timer = clock.setInterval(tick, USAGE_MS);
        /** @type {any} */ (timer).unref?.();
      }
      attach();
      if (!started) return;
      settle();
      void readUsage();
    },
    /** The switches changed: the item is redrawn only when this one did. */
    sync() {
      if (enabled() !== drawnOn) redraw();
    },
    /** A reader of its own timer has news (a basic harness's plan). */
    usageChanged: () => void (timer && readUsage()),
    close: stopWatching,
  };
}

module.exports = { createMenuStatus, SETTLE_MS, USAGE_MS };
