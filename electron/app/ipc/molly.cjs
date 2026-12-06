// IPC and wiring for Molly's bots: the store behind the `molly` flag, the bot chats, the page's calls and the tools a bot chat may use. Nothing opens or shows while the flag is off.
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { isEnabled } = require('../../platform/flags.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { openStore, acknowledgeDamage } = require('../../molly/store/index.cjs');
const { createMolly } = require('../../molly/service.cjs');
const { registerMollyTools } = require('../../molly/tools.cjs');
const { confineRequestChats } = require('../../molly/requestChats.cjs');
const { setBotContextProvider } = require('../../molly/contract/context.cjs');
const { ChatStarter } = require('../../platform/chatStart.cjs');
const { permissionParams } = require('../../harness/codexParams.cjs');
const { ownerOf } = require('../../platform/segmentOwner.cjs');
const gitPlatform = require('../../platform/git.cjs');
const { readPullRequest } = require('../../platform/prGithub.cjs');
const { currentLinear } = require('../../platform/startSource.cjs');
const { createAskIntake } = require('../../molly/asks/intake.cjs');
const { createGithubAsks } = require('../../molly/asks/github.cjs');
const { createLinearAsks } = require('../../molly/asks/linear.cjs');
const { createHookSource } = require('../../molly/asks/webhooks.cjs');
const { botSettings } = require('../../../shared/molly/settings.mjs');
const { createSlackAsks } = require('../../molly/asks/slack.cjs');
const { createBotGroups } = require('../../molly/groups.cjs');
const { createBotsPhone } = require('../../molly/phone.cjs');
const { setBotsPhone } = require('../../molly/contract/phone.cjs');
const { slackManifest, createAppUrl } = require('../../../shared/molly/slack.mjs');
const { savedHarnessKind } = require('../../../shared/defaultHarness.mjs');
const { chooseHarness } = require('../../session/orchestration/autoHarness.cjs');

/** Where bot home folders live: the person's own folder, readable and editable. */
const botsRoot = (home = os.homedir()) => path.join(home, '.mopilot', 'bots');

/**
 * Makes the database owner-only (#2144): a new file is created 0600 before SQLite opens it (it gives the -wal and -shm files
 * the same access), and one an earlier build left open loses its group and other access.
 */
function keepDatabasePrivate(fsOps, file) {
  if (!fsOps.existsSync(file)) fsOps.writeFileSync(file, '', { mode: 0o600 });
  for (const sfx of ['', '-wal', '-shm']) if (fsOps.existsSync(file + sfx)) fsOps.chmodSync(file + sfx, 0o600);
}

/**
 * @param {{ handle: (channel: string, fn: (...args: any[]) => unknown) => void }} ipcMain
 * @param {{ app: { getPath: (name: 'userData') => string }, readState: () => any, broadcastAll: (channel: string, payload?: unknown) => void,
 *           announceRunChat: (event: any) => void, live: any, run?: any, claude?: any, handle: (channel: string, fn: (...args: any[]) => unknown) => void }} deps
 * @param {{ enabled?: () => boolean, fsOps?: any, now?: () => number, newId?: () => string, openDb?: (file: string) => any,
 *           root?: string, createStarter?: () => any, store?: any, readPr?: (url: string, cwd: string) => Promise<any>, sources?: Record<string, any>,
 *           flag?: (key: string) => boolean, webhook?: any, safeStorage?: any, fetch?: any, WebSocket?: any, setTimer?: any, clearTimer?: any }} [o] for tests
 */
function register(ipcMain, deps, o = {}) {
  const { app, readState, broadcastAll, announceRunChat, live, run } = deps;
  const enabled = o.enabled ?? (() => isEnabled('molly'));
  const fsOps = o.fsOps ?? fs;
  const now = o.now ?? Date.now;
  const dir = path.join(app.getPath('userData'), 'molly');
  const file = path.join(dir, 'molly.db');
  const root = o.root ?? botsRoot();

  /** ChatStarter over main's sessions: bot chats are ordinary chats, made without a window. */
  const makeStarter = () =>
    new ChatStarter({
      prefs: () => readState()?.prefs ?? {},
      codexThread: async ({ cwd, model, permission }) => {
        const prefs = readState()?.prefs ?? {};
        const r = await live.codex.startThread({
          cwd,
          model: model ?? prefs.model,
          ...permissionParams(permission),
          ephemeral: false,
          serviceTier: prefs.serviceTier,
        });
        return r.thread;
      },
      claudeSession: (key, info) => live.claudeTurns.registerSession(key, info),
      claudeOwn: (key, options) => live.claudeTurns.setOwn(key, options),
      acpSession: (key, info) => live.acpTurns.registerSession(key, info),
      chats: live.chats,
      worktree: gitPlatform.worktreeAdd,
      script: gitPlatform.runScript,
      started: announceRunChat,
      changed: (id) => broadcastAll('chats:changed', { id, chat: live.chats.get(id) }),
    });

  // a request chat's session gets none of its harness's own tools or the user's MCP servers
  const confinesRequests = confineRequestChats(deps.claude, () => live.chats);

  const service = createMolly({
    enabled,
    openStore: () => {
      fsOps.mkdirSync(dir, { recursive: true, mode: 0o700 });
      keepDatabasePrivate(fsOps, file);
      return o.store ?? openStore({ file, now, newId: o.newId, openDb: o.openDb, fsOps });
    },
    dir,
    root,
    chats: live.chats,
    chatStarter: o.createStarter ? o.createStarter() : makeStarter(),
    controller: live.controller,
    send: (chatId, item) => live.controller.send(chatId, item, null, true),
    prefs: () => readState()?.prefs ?? {},
    broadcast: (channel, payload) => broadcastAll(channel, payload),
    onError: (e) => noteIgnored('open the Molly database', e),
    now,
    newId: o.newId,
    fsOps,
    // a bot's pull-request waits read GitHub with the owner's own gh sign-in, review feedback included
    readPr: o.readPr ?? ((url, cwd) => readPullRequest(run, cwd, url, true)),
    markUnattended: (chatId, scheduled) => live.sessions?.patch?.(chatId, { scheduled }),
    confinesRequests,
  });
  live.molly = service;
  // requests from outside (B6, B7): each source read from this computer with the owner's own sign-ins
  const flag = o.flag ?? ((key) => isEnabled(key));
  const safe = o.safeStorage ?? require('electron').safeStorage;
  /** @type {any} */
  let asks = null;
  // a bot's own Slack app: its tokens sealed with the system keychain, never in a chat's context
  const slack = createSlackAsks({
    fetch: o.fetch ?? globalThis.fetch,
    WebSocket: o.WebSocket ?? globalThis.WebSocket,
    store: () => service.store,
    seal: (text) => safe.encryptString(text).toString('base64'),
    unseal: (text) => safe.decryptString(Buffer.from(text, 'base64')),
    push: (event) => asks.push('slack', event),
    onError: (e) => noteIgnored("keep a bot's Slack connection", e),
    // direct messages seen before, from the newest of each, to catch up after a dropped connection
    missed: (botId) => {
      const newest = new Map();
      for (const ask of service.store.asks.list(botId, 200)) {
        const ts = ask.externalId.split(':')[1];
        // the latest Slack timestamp per direct-message channel, whatever order the requests were recorded in
        if (ask.source === 'slack' && /^D/.test(String(ask.replyTo.channel)) && !(Number(newest.get(ask.replyTo.channel)) >= Number(ts)))
          newest.set(ask.replyTo.channel, ts);
      }
      return [...newest].map(([channel, oldest]) => ({ channel, oldest }));
    },
    ...(o.setTimer ? { setTimer: o.setTimer, clearTimer: o.clearTimer } : {}),
  });
  // webhooks wait on the account service until this Mac picks them up with the account's session
  const webhook = o.webhook ?? createHookSource({ api: () => (live.mopilot?.api ? (p, init) => live.mopilot.api(p, init) : null) });
  const sources = o.sources ?? {
    // `gh api` reads no folder: it runs in the app's own, which a deleted bots folder cannot take away
    github: createGithubAsks({ run, cwd: app.getPath('userData'), now }),
    linear: createLinearAsks({ linear: currentLinear, now }),
    slack,
    webhook,
  };
  asks = createAskIntake({
    ...service.internals,
    enabled,
    setSettings: (botId, patch) => service.setSettings(botId, patch),
    broadcast: (channel) => broadcastAll(channel),
    onError: (e) => noteIgnored('take a request from outside for a bot', e),
    sources,
    sourceOn: (name) => flag(name === 'slack' ? 'molly.slack' : 'molly.asks'),
  });
  /** Slack connections follow their flag: opened while it is on, closed when it goes off. */
  const followSlack = () => {
    // startAll never rejects: each bot's connection reports its own failure
    if (enabled() && flag('molly.slack') && service.sync()) void slack.startAll(service.list().map((b) => b.id));
    else slack.stopAll();
  };
  live.mollyAsks = asks;
  // groups of bots (B8): rooms on this computer, and bot-to-bot requests
  const groups = createBotGroups({
    ...service.internals,
    peers: () => live.peerRuntime?.service ?? null,
    broadcast: (channel) => broadcastAll(channel),
    now,
    onError: (e) => noteIgnored('deliver a group message to a bot', e),
  });
  live.mollyGroups = groups;
  // what a paired phone sees and does (B9); a phone that reads the bots first makes the first one as the page would
  const phone = createBotsPhone({ service, asks, groups });
  live.mollyPhone = { ...phone, view: async () => (await prepareFirst(), phone.view()) };
  const unsetPhone = setBotsPhone(() => (service.enabled ? live.mollyPhone : null));
  setBotContextProvider((chatId) => service.context(chatId));
  if (live.capabilities && typeof live.capabilities.register === 'function')
    registerMollyTools(live.capabilities, { service, owner: (ctx) => ownerOf(live.chats?.records, ctx), asks, groups });
  const stopService = service.start();
  const stopAsks = asks.start();
  followSlack();
  const slackTimer = setInterval(followSlack, 60_000);
  slackTimer.unref?.();
  const stop = () => {
    stopService();
    stopAsks();
    clearInterval(slackTimer);
    slack.stopAll();
    unsetPhone();
  };

  // errors come back as values, so the window sees the message and its code (the bridge's call() rethrows them)
  const handle = (channel, fn) => deps.handle(channel, fn);
  // a bot made without a harness named (the first one, New bot) runs where start_session's harness "auto" would put a
  // session (autoHarness.cjs): a subscription with usage left before pay per use, the default harness for new chats
  // first among equals; that default when none can, or before the orchestrator is up
  const harnessForNewBot = async () => {
    const own = savedHarnessKind(readState()?.prefs);
    if (!live.orchestrator) return own;
    try {
      return (await chooseHarness(live.orchestrator, null, { own })).harness;
    } catch (e) {
      if (/** @type {any} */ (e)?.code !== 'no_harness') noteIgnored('pick the harness for a new bot', e);
      return own;
    }
  };
  /** @type {Promise<void> | null} the first bot's harness being picked: a second read of the page waits for it */
  let firstBot = null;
  const prepareFirst = () =>
    (firstBot ??= (async () => {
      if (service.needsFirst()) service.makeFirst(await harnessForNewBot());
    })().finally(() => {
      firstBot = null;
    }));
  handle('molly:state', async () => {
    await prepareFirst();
    const state = /** @type {any} */ (service.state());
    if (!state.ok) return state;
    return {
      ...state,
      sources: asks.sourceErrors(),
      groups: groups.view(),
      // the gateway's servers a bot may be given; their tools and credentials stay in the gateway
      toolServers: (live.gateway?.view?.().servers ?? []).map((s) => ({ key: s.key, name: s.name, status: s.status })),
      bots: state.bots.map((b) => ({
        ...b,
        slack: slack.status(b.id),
        held: groups.held(b.id),
        answersRequests: confinesRequests(b.harness),
      })),
    };
  });
  handle('molly:create', async (input) => service.createBot(input?.harness ? input : { ...input, harness: await harnessForNewBot() }));
  handle('molly:update', (id, patch) => service.updateBot(id, patch));
  handle('molly:remove', (id) => service.removeBot(id));
  handle('molly:openChat', (id, role) => service.openChat(id, role));
  handle('molly:itemAdd', (botId, input) => service.addItem(botId, input));
  handle('molly:itemUpdate', (botId, number, patch) => service.updateItem(botId, number, patch, { actor: 'owner' }));
  handle('molly:itemClose', (botId, number, options) => service.closeItem(botId, number, { ...options, actor: 'owner' }));
  handle('molly:itemLink', (botId, number, kind, ref) => service.linkItem(botId, number, kind, ref));
  handle('molly:memoryForget', (botId, fact) => service.forgetMemory(botId, fact));
  handle('molly:memoryUndo', (botId, id) => service.undoMemory(botId, id));
  handle('molly:soulUpdate', (botId, text) => service.updateSoul(botId, text));
  handle('molly:suggestDismiss', (botId, id) => service.dismissSuggestion(botId, id));
  handle('molly:suggestStart', (botId, id) => service.startSuggestion(botId, id));
  handle('molly:waitCancel', (botId, id) => service.cancelWait(botId, id));
  handle('molly:settings', (botId, patch) => service.setSettings(botId, patch));
  handle('molly:runNow', (botId, kind) => service.runNow(botId, kind));
  handle('molly:hand', (botId, chatId, input) => service.handChat(botId, chatId, input));
  handle('molly:askAllow', (botId, askId) => asks.allow(botId, askId));
  handle('molly:askIgnore', (botId, askId) => asks.ignore(botId, askId));
  handle('molly:slackManifest', (botId) => {
    const bot = service.bot(botId);
    if (!bot) throw Object.assign(new Error('No such bot.'), { code: 'not_found' });
    const manifest = slackManifest({ name: bot.name, purpose: bot.purpose });
    return { manifest, url: createAppUrl(manifest) };
  });
  handle('molly:slackConnect', (botId, input) => {
    if (!service.bot(botId)) throw Object.assign(new Error('No such bot.'), { code: 'not_found' });
    return slack.connect(botId, input);
  });
  handle('molly:slackDisconnect', (botId) => slack.disconnect(botId));
  // a webhook is one hook on the account service and the bot's automation for it; its URL is answered this once
  handle('molly:hookCreate', async (botId, input) => {
    const bot = service.bot(botId);
    if (!bot) throw Object.assign(new Error('No such bot.'), { code: 'not_found' });
    const prompt = String(input?.prompt ?? '').trim();
    if (!prompt) throw Object.assign(new Error('Say what the bot does when it is called.'), { code: 'bad_prompt' });
    const hook = await webhook.create(botId, String(input?.name ?? '').trim() || 'Webhook');
    service.setSettings(botId, {
      events: [...botSettings(bot.settings).events, { id: hook.id, source: 'webhook', event: hook.id, prompt }],
    });
    return hook;
  });
  handle('molly:hookRemove', async (botId, hookId) => {
    const bot = service.bot(botId);
    if (!bot) throw Object.assign(new Error('No such bot.'), { code: 'not_found' });
    await webhook.remove(hookId);
    return service.setSettings(botId, { events: botSettings(bot.settings).events.filter((e) => e.event !== hookId) });
  });
  handle('molly:groupCreate', (input) => groups.create(input));
  handle('molly:groupUpdate', (id, patch) => groups.update(id, patch));
  handle('molly:groupRemove', (id) => groups.remove(id));
  handle('molly:groupPost', (id, text) => groups.post(id, text));
  handle('molly:acknowledge', () => {
    acknowledgeDamage(file, fsOps);
    service.clearError();
    service.sync();
    broadcastAll('molly:changed');
    return true;
  });
  return { service, stop };
}

module.exports = { register, botsRoot };
