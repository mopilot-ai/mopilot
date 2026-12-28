// The remote methods that read: the machine, the sidebar's chats, projects and scheduled tasks, and the menus a new chat or a chat offers.
const { stateOf } = require('../chatState.cjs');
const { macAsks } = require('../../../shared/compat.mjs');
const { cleanComputerName } = require('../../../shared/remote/computerName.mjs');
const { hostIdOf } = require('../phoneMachines.cjs');
const { ledgerOf } = require('../sendIdentity.cjs');
// the app's one MoMo gate (a main-process singleton, as for momoAllowed): whether the server said the account may not see MoMo, and which account it is
const { momoRevokedFor, momoUserId } = require('../../momo/access.cjs');
const { readUsageGlance } = require('../usageGlance.cjs');

/** Where a new chat starts (the saved default, the last used and whether new chats follow it), with each machine's last agent only for an account with Host. @param {any} svc */
function startFor(svc) {
  const start = svc.ops.newChatStart();
  return svc.hostAllowed() ? start : { ...start, machines: {} };
}

/** How long a list waits for the lines each chat's folder changed: Git answers a later list (the numbers are kept), never this one late. */
const STATS_WAIT_MS = 150;
/** How long the command line's list waits for the harnesses' own lists. */
const CLI_LIST_WAIT_MS = 15_000;

/** The numbers if they come within `ms`, else none, whatever the reader does (it may never answer); the list is not held for them. @param {() => Promise<Map<string, any>> | undefined} read @param {number} ms */
async function statsWithin(read, ms) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(new Map()), ms);
  });
  try {
    return (await Promise.race([new Promise((resolve) => resolve(read())).catch(() => new Map()), late])) ?? new Map();
  } finally {
    clearTimeout(timer);
  }
}

/** A row's state now, and the words for it: what a waiting chat asks, when a running turn began. @param {Map<string, string>} asks */
function factsOf(/** @type {any} */ svc, /** @type {string} */ chatId, asks) {
  const state = stateOf(svc.ops.turn(chatId));
  const ask = state === 'waiting' ? asks.get(chatId) : undefined;
  const since = state === 'running' ? svc.rowFacts.since(chatId) : undefined;
  return { state, ...(ask && { ask }), ...(since !== undefined && { since }) };
}

/** The account this Mac's word on MoMo is about (allowed, or said not to be); none when it says nothing of MoMo. */
const speaksFor = (/** @type {any} */ svc) => (svc.momoAllowed() || momoRevokedFor() ? (momoUserId() ?? momoRevokedFor()) : null);

/** The window's permission ceiling a phone may set, as the Mac's policy has it. */
const ceilingOf = (/** @type {any} */ svc) => svc.policy.permissionCeiling?.() ?? 'auto-review';

module.exports = {
  'machine.hello': async (svc, client, params) => {
    // a phone's own cardKinds (shared/remote/schema.mjs), kept on its client for the life of this pairing's connection
    // (electron/remote/service.cjs phoneCardSupport); the panel client (never 'phone') is exempt, it always ships with this Mac.
    // Several phone call sites hit this method directly (not only the one capabilities() caches, mobile/src/remote/client.ts)
    // and none but that one ever sends cardKinds: a later, cardKinds-less hello in the same connection must not clobber what
    // an earlier one already said, so a report only ever raises what's known, never lowers it back to unknown within one connection.
    if (client.kind === 'phone' && params.cardKinds.length) client.cardKinds = params.cardKinds;
    return {
      v: 1,
      app: svc.version,
      // the oldest phone this Mac works with (shared/compat.mjs); none said when it works with any
      ...(macAsks(svc.floors) ? { floors: macAsks(svc.floors) } : {}),
      // null when the name is unusable; an older Mac sends none and the phone says "Computer"
      name: cleanComputerName(svc.machineName()),
      capabilities: {
        methods: svc.methodsFor(client),
        // MoMo's two fields are absent (not false) for an account it is not allowed for, so such a phone learns nothing of it
        ...(svc.momoAllowed() ? { momo: true } : {}),
        // …and `momo: false` only when the server said, in this run, that this account may not see it (a revoke); a Mac that is offline, signed out or still loading says nothing. `momoAccount` is whose answer it is: a phone of another account reads neither
        ...(!svc.momoAllowed() && momoRevokedFor() ? { momo: false } : {}),
        ...(speaksFor(svc) ? { momoAccount: speaksFor(svc) } : {}),
        // MoMo's home (momo.home.view / momo.home.intent / the momo.home.changed event): absent unless MoMo is allowed and the `momo.home` flag is on
        ...(svc.homeOffered() ? { momoHome: true } : {}),
        pushSettings: !!svc.pushSettings,
        // the Mac lets a phone change MoMo's brain (Settings › MoMo › Brain); false for an account MoMo isn't allowed for
        ...(svc.momoAllowed() ? { momoBrainSet: svc.momo()?.brain?.allowedToSet?.() === true } : {}),
        mirrors: svc.mirror.available(client),
        permissionCeiling: ceilingOf(svc),
        // chat.send takes a sendId and answers a repeat of it once; a phone queues messages for later only with a Mac that does
        sendId: true,
        messageIdentity: 1,
        // Dedicated to MoMo's inner id + expectedChatId contract; sendId alone never certifies MoMo replay.
        ...(svc.momoAllowed() && (await ledgerOf(svc).ready()) && svc.momoAllowed() ? { momoSendDedup: 1 } : {}),
        // chats.recent takes an offset and answers `more`; a phone pages the list only with a Mac that does
        chatsPaging: true,
        // chats.recent names the chat that started each linked chat (`parentId`) and how its last turn ended (`ended`)
        linkedChats: true,
        // the user's remote machines (machines.list, machines.changed, chat.move, a chat's `hostId`); false for an account without Host
        machines: svc.hostAllowed?.() === true,
        // a phone follows, sends to, stops and starts a machine's chat itself (host.phoneChat, X4); it needs its own enrollment too
        phoneChat:
          svc.hostAllowed?.() === true && svc.host()?.phoneDirect?.enabled?.() === true && svc.host()?.phoneChat?.enabled?.() === true,
        // chat.move back to this Mac names a saved project by `projectId` (no path); a Mac without it takes only a `folder`
        moveToProject: svc.hostAllowed?.() === true,
        // chats.rename and chats.archive (the sidebar's Rename, Archive and Restore); a Mac without them leaves the phone's items off
        renameChats: typeof svc.ops?.renameChat === 'function',
        archiveChats: typeof svc.ops?.archiveChat === 'function',
        // chat.tasks and chat.taskStop (a chat's running sub-agents and background commands, flag phone.runningTasks); a phone shows its strip only on true
        runningTasks: svc.ops?.runningTasks?.on() === true,
        // chat.sideChat (the Mac's Side chat, a temporary fork); a Mac without it leaves the phone's menu item off, saying why
        sideChats: typeof svc.ops?.sideChat === 'function',
        // a page of older rows after the first costs this Mac a slice, not a read of the transcript (panelRowsCache.cjs): a phone fills a chat's older rows in the background only with a Mac that does (#5379)
        olderRowsHeld: true,
      },
    };
  },
  'chats.recent': async (svc, client, p) => {
    /** @type {{ harness: string, error: string }[]} */
    const unavailable = [];
    // the command line is told nothing later, so it waits for each harness's list and hears which one is missing (#6568);
    // a phone shows the chats that wait for the person above all others, so its first page has them however old they are
    const how =
      client.kind === 'cli' ? [{ waitMs: CLI_LIST_WAIT_MS, unavailable }] : client.kind === 'phone' ? [{ waitingFirst: true }] : [];
    // one extra row tells whether another page follows without a second query
    const rows = await svc.ops.recent(p.limit + 1, p.archived, p.offset, p.query, ...how);
    const chats = rows.slice(0, p.limit);
    // additive: the lines each chat's folder has changed since its last commit (an old Mac sends none; a chat Git could not answer for within the deadline has none)
    // additive too: what each waiting chat asks, read beside them and held no longer
    const [stats, asks] = await Promise.all([
      statsWithin(() => svc.ops.review?.statsFor?.(chats.map((c) => c.id)), STATS_WAIT_MS),
      svc.rowFacts.asksWithin(
        chats.filter((c) => stateOf(svc.ops.turn(c.id)) === 'waiting').map((c) => c.id),
        STATS_WAIT_MS,
      ),
    ]);
    const host = svc.hostAllowed();
    return {
      chats: chats.map((c) => ({
        ...c,
        ...factsOf(svc, c.id, asks),
        // additive, for an account with Host only: the machine it runs on, null for this Mac (none said is this Mac too)
        ...(host && { hostId: hostIdOf(svc, c.id) }),
        ...(stats.has(c.id) && { changes: stats.get(c.id) }),
      })),
      more: rows.length > p.limit,
      ...(unavailable.length > 0 && { unavailable }),
      // additive: the words these chats were searched by (an older Mac looks for nothing and repeats nothing)
      ...(p.query && { query: p.query }),
      // additive: this Mac's clock, so a phone whose clock differs can read each chat's `at` against its own
      now: Date.now(),
    };
  },
  'chats.pin': (svc, _client, p) => {
    if (!svc.ops.pin(p.chatId, p.pinned)) throw new Error("That chat isn't in MoPilot.");
    return { pinned: p.pinned };
  },
  'projects.list': (svc) => ({ projects: svc.ops.projects() }),
  'scheduled.list': async (svc) => {
    const tasks = await svc.ops.scheduled();
    if (!svc.hostAllowed()) return { tasks: tasks.map(({ hostId: _h, firesWhileMacAway: _f, ...t }) => t) };
    // additive, for an account with Host only: the machine a task runs on, and whether that machine fires it itself while this Mac is away
    return {
      tasks: tasks.map((t) => ({
        ...t,
        hostId: typeof t.hostId === 'string' ? t.hostId : null,
        firesWhileMacAway: t.firesWhileMacAway === true,
      })),
    };
  },
  'usage.get': (svc, _client, p) => svc.ops.usage(p),
  'usage.glance': (svc, _client, p) => readUsageGlance(svc, p),
  'accounts.get': (svc) => svc.ops.accounts(),
  'harnesses.list': async (svc, _client, p) => ({
    harnesses: await svc.ops.harnesses(),
    // additive: where a new chat starts as this Mac's prefs say (shared/harnessStart.mjs), so New chat on the phone starts where the app would;
    // each machine's last agent only for an account with Host (an older Mac sends none, and the phone keeps its own rule)
    ...(svc.ops.newChatStart && { start: startFor(svc) }),
    // additive, on request: every harness with its state and whether a chat can move to it (an older Mac sends none)
    ...(p.states && svc.ops.harnessStates && { states: await svc.ops.harnessStates() }),
  }),
  'options.get': (svc, _client, p) => svc.ops.options(p),
  'commands.list': async (svc, client, p) => {
    svc.assertPaired(client);
    const found = await svc.ops.commands(p);
    svc.assertPaired(client);
    return found;
  },
  'dictation.engine': async (svc) => ({ engine: await svc.ops.dictation.engine() }),
  'panel.browserSettings': (svc, _client, p) => svc.ops.browserSettings(p),
};
