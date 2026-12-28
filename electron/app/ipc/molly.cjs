// IPC and wiring for Molly's bots: the store behind the `molly` flag, the bot chats, the page's calls and the tools a bot chat may use. Nothing opens or shows while the flag is off.
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { isEnabled } = require('../../platform/flags.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { openStore, acknowledgeDamage } = require('../../molly/store/index.cjs');
const { createMolly } = require('../../molly/service.cjs');
const { registerMollyTools } = require('../../molly/tools.cjs');
const { createWorkers } = require('../../molly/workers.cjs');
const { ProjectsStore } = require('../../platform/projects.cjs');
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
const { createAgentFailing } = require('../../molly/agentFailing.cjs');
const { createBotsPhone } = require('../../molly/phone.cjs');
const { setBotsPhone } = require('../../molly/contract/phone.cjs');
const { slackManifest, createAppUrl } = require('../../../shared/molly/slack.mjs');
const { NEED_KEYS } = require('../../../shared/attention.mjs');
const { createSessionSettings } = require('../sessionSettings.cjs');
const { addHook, addGuard } = require('../../session/hookChain.cjs');
const { switchLabel } = require('../../session/switchAdapters.cjs');
const acpQuirks = require('../../harness/quirks/index.cjs');
const { newBotHarness, canRun } = require('../newBotHarness.cjs');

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
 *           announceRunChat: (event: any) => void, live: any, run?: any, claude?: any, shell: { showItemInFolder: (path: string) => void }, handle: (channel: string, fn: (...args: any[]) => unknown) => void }} deps
 * @param {{ enabled?: () => boolean, fsOps?: any, now?: () => number, newId?: () => string, openDb?: (file: string) => any,
 *           root?: string, projects?: () => { name?: string, path: string }[], createStarter?: () => any, store?: any, readPr?: (url: string, cwd: string) => Promise<any>, sources?: Record<string, any>,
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

  // the agent a bot nobody named one for runs on now: the first one, and New bot's suggestion
  const pickAgent = () => newBotHarness(live, () => readState()?.prefs);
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
    // what the owner said on an item is their own message, admitted as one typed in the chat is
    send: (chatId, item) => live.controller.send(chatId, live.peerRuntime?.userTurn?.(chatId, item) ?? item, null, true),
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
    stopChat: (chatId) => live.controller.stopChat(chatId),
    // a chat on another machine goes on there when this app closes
    running: (chatId) => live.controller.state.running(chatId) && !live.controller.remote?.owns?.(chatId),
    ending: () => live.exitGate?.passed === true,
    agentName: (kind) => switchLabel(kind, acpQuirks),
    // a bot's Home Chat follows its agent: the app's own in-place switch, settled at the chat's next message
    moveHome: (chatId, to) =>
      createSessionSettings({
        live,
        prefs: () => readState()?.prefs ?? {},
        usable: (kind) => canRun(live, kind),
      }).switchHarness(chatId, to),
    pickAgent,
    agentRuns: (kind) => canRun(live, kind),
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
    onChange: () => broadcastAll('molly:changed'),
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
  // a bot's workers: started in the project its owner means (the saved projects, read each time), by the orchestrator that starts every linked chat
  const projectsFile = path.join(app.getPath('userData'), 'projects.json');
  const workers = createWorkers({
    service,
    orchestrator: () => live.orchestrator,
    projects: o.projects ?? (() => new ProjectsStore(projectsFile).list().projects),
  });
  if (live.capabilities && typeof live.capabilities.register === 'function')
    registerMollyTools(live.capabilities, { service, owner: (ctx) => ownerOf(live.chats?.records, ctx), asks, groups, workers });
  if (live.controller) {
    // a folder the owner wrote to a bot in one of its chats is one they named to it (workers.cjs)
    addGuard(live.controller, 'beforeDispatch', (e) => {
      try {
        workers.dispatching(e);
      } catch (error) {
        noteIgnored('note a folder a bot’s owner named', error);
      }
    });
    // a bot that edited MEMORY.md or SOUL.md with its file tool shows on the Memory page when its turn ends
    addHook(live.controller, 'onFinished', (e) => {
      try {
        service.turnEnded(e.chatId, e);
      } catch (error) {
        noteIgnored('read a bot’s memory after its turn', error);
      }
      try {
        groups.turnEnded(e.chatId, e);
      } catch (error) {
        noteIgnored('tell a room its member’s turn ended', error);
      }
    });
    const agentFailing = createAgentFailing({ ...service.internals, broadcast: (channel) => broadcastAll(channel) });
    addHook(live.controller, 'onFailure', (chatId, failure) => {
      try {
        agentFailing(chatId, failure);
        service.turnFailed(chatId, failure);
      } catch (error) {
        noteIgnored('remember why a bot’s turn failed', error);
      }
    });
    // a background run whose turn ends without finishing is recorded with why
    addHook(live.controller, 'onSkipped', (chatId) => {
      try {
        service.runSkipped(chatId);
      } catch (error) {
        noteIgnored('record a skipped background run', error);
      }
    });
    addHook(live.controller, 'onCrash', (chatId) => {
      try {
        service.turnCrashed(chatId);
      } catch (error) {
        noteIgnored('record a background run whose agent quit', error);
      }
    });
    addHook(live.controller.state, 'publish', (e) => {
      if (!NEED_KEYS.some((k) => Object.hasOwn(e?.patch ?? {}, k))) return;
      try {
        service.turnChanged(e.chatId);
      } catch (error) {
        noteIgnored('remember which chats a bot’s workers run in', error);
      }
    });
  }
  const stopService = service.start();
  const stopAsks = asks.start();
  followSlack();
  const slackTimer = setInterval(followSlack, 60_000);
  slackTimer.unref?.();
  // a switch in Settings > Labs reaches every part at once: the store closes or opens, Slack connections follow, pages read again
  live.mollyFollow = () => {
    if (service.sync()) service.recoverCutOff();
    else groups.stop();
    followSlack();
    broadcastAll('molly:changed');
  };
  const stop = () => {
    stopService();
    stopAsks();
    groups.stop();
    clearInterval(slackTimer);
    live.mollyFollow = null;
    slack.stopAll();
    unsetPhone();
  };

  // errors come back as values, so the window sees the message and its code (the bridge's call() rethrows them)
  const handle = (channel, fn) => deps.handle(channel, fn);
  /** @type {Promise<void> | null} the first bot's harness being picked: a second read of the page waits for it */
  let firstBot = null;
  const prepareFirst = () =>
    (firstBot ??= (async () => {
      if (service.needsFirst()) service.makeFirst(await pickAgent());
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
  // what a new bot starts with, shown on the New bot screen before it is made: its agent and its permission
  handle('molly:newBotDefaults', async () => ({
    harness: await pickAgent(),
    permission: readState()?.prefs?.permission || 'default',
  }));
  handle('molly:create', async (input) => service.createBot(input?.harness ? input : { ...input, harness: await pickAgent() }));
  handle('molly:update', async (id, patch) => {
    const before = service.bot(id)?.harness;
    const bot = service.updateBot(id, patch);
    if (bot.harness === before) return bot;
    await service.followHarness(id);
    return service.bot(id);
  });
  handle('molly:remove', (id) => service.removeBot(id));
  handle('molly:openChat', (id, role) => service.openChat(id, role));
  handle('molly:itemAdd', (botId, input) => service.ownerOpens(botId, input));
  handle('molly:itemSay', (botId, number, text) => service.ownerSays(botId, number, text));
  handle('molly:itemClose', (botId, number, options) => service.closeItem(botId, number, { ...options, actor: 'owner' }));
  handle('molly:itemContinue', (botId, number) => service.continueItem(botId, number));
  handle('molly:itemLink', (botId, number, kind, ref) => service.linkItem(botId, number, kind, ref));
  handle('molly:memoryForget', (botId, fact) => service.forgetMemory(botId, fact));
  handle('molly:memoryUndo', (botId, id) => service.undoMemory(botId, id));
  handle('molly:soulUpdate', (botId, text) => service.updateSoul(botId, text));
  handle('molly:suggestDismiss', (botId, id) => service.dismissSuggestion(botId, id));
  handle('molly:suggestStart', (botId, id) => service.startSuggestion(botId, id));
  handle('molly:waitRetry', (botId, id) => service.retryWait(botId, id));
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
  // the kept copy of a damaged store, shown in the file manager; its path never reaches the page
  handle('molly:revealCopy', () => {
    const copy = /** @type {any} */ (service.error)?.setAside;
    // the store's own path holds an empty new file once the damaged one is set aside, so it is never shown in its place
    if (!copy || !fsOps.existsSync(copy)) throw Object.assign(new Error('There is no copy to show.'), { code: 'no_copy' });
    deps.shell.showItemInFolder(copy);
    return true;
  });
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
