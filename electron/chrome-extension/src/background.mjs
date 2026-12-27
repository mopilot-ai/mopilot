// The extension's service worker wiring (design D5, B2 step 2): Chrome's events to the sessions, the connection to MoPilot, pairing from its page, the toolbar badge.
//
// The pairing code lives in chrome.storage.local (only this extension reads it); the options page sets or
// clears it with a runtime message, which only this extension's own pages may send. While it isn't paired (or MoPilot no longer knows its code), it asks MoPilot's native host for a claim code on install, at startup and with
// every reconnect alarm; MoPilot then asks the user "Allow Chrome to connect?" and the pairing
// completes with no page and no code (#1632). Disconnect on the page holds those asks until the user presses Connect.
import { Client, claimPairing } from './client.mjs';
import { ContextMenu } from './contextMenu.mjs';
import { Downloads } from './downloads.mjs';
import { HostPairing } from './hostPairing.mjs';
import { PanelLink } from './panelLink.mjs';
import { panelRequest } from './panelRequest.mjs';
import { readPolicy } from './policy.mjs';
import { DRAFT_CHAT, parseClaimCode, parsePairingCode } from './protocol.mjs';
import { openPanel, perTabPanels } from './panelTab.mjs';
import { PanelState } from './panelState.mjs';
import { Sessions } from './sessions.mjs';
import { ShareRequests } from './shareRequests.mjs';
import { reopenPage } from './statusFollow.mjs';
import { TabNotices } from './tabNotices.mjs';
import { setSurvey } from './uninstallSurvey.mjs';
import { Updates } from './updates.mjs';

export const RECONNECT_ALARM = 'mopilot-reconnect';
/** The badge only when the user has something to do, as Claude in Chrome's amber "!" (connected or connecting: none). */
const BADGE = Object.assign(Object.create(null), { unauthorized: '!', unpaired: '!', 'update-required': '!' });
export const BADGE_COLOR = '#F59E0B';
/** Where Download MoPilot goes: the app's download page, which offers the build for this computer. */
export const DOWNLOAD_URL = 'https://mopilot.ai/download';

/**
 * The pairing as stored, or null.
 * @param {any} chrome
 */
export async function readPairing(chrome) {
  const got = await chrome.storage.local.get('pairing');
  return parsePairingCode(got?.pairing);
}

/**
 * Starts the extension in a service worker's global scope (`g`: chrome, WebSocket, crypto, the timers and, in tests, now).
 * @param {any} g
 */
export function startBackground(g) {
  const chrome = g.chrome;
  const log = (what, error) => console.warn(`MoPilot: couldn't ${what}:`, error);
  /** @type {Client} */
  let client;
  // Disconnect on the page: the extension doesn't ask MoPilot by itself until Connect (kept across restarts)
  let held = false;
  const holding = chrome.storage.local.get('held').then(
    (got) => {
      held = got?.held === true;
    },
    (error) => log('read whether the extension was disconnected', error),
  );
  const hold = (/** @type {boolean} */ on) => {
    held = on;
    return on ? chrome.storage.local.set({ held: true }) : chrome.storage.local.remove('held');
  };
  chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR }).catch((error) => log('color the badge', error));
  /** The side panel's pages hear of MoPilot's updates and of the connection changing (no page open: dropped). */
  const toPanel = (/** @type {object} */ event) => {
    Promise.resolve(chrome.runtime.sendMessage({ type: 'panelEvent', event })).catch((error) => {
      // no side panel open is the usual case, not a failure
      if (!/Receiving end does not exist/.test(String(error?.message))) log('tell the side panel what changed', error);
    });
  };
  const panel = new PanelLink({ send: (m) => client.send(m), connected: () => client.status === 'connected', event: toPanel, timers: g });
  const sessions = new Sessions({ chrome, send: (m) => client.send(m), storage: chrome.storage.session, log, sourcedPopups: true });
  // the side panel's notice for the tab in front, and the blocked page for an agent's tab (tabNotices.mjs)
  const notices = new TabNotices({ chrome, held: (tabId) => sessions.owner.has(tabId), notify: () => toPanel({ kind: 'tabNotice' }), log });
  sessions.debuggers.onBlocked = (tabId) => notices.extensionBlocked(tabId);
  // the agent's request for a tab: its page (share.html) and the grant only the user's click there makes (shareRequests.mjs)
  const shares = new ShareRequests({ chrome, sessions, send: (m) => client.send(m), log });
  const panelState = new PanelState(chrome);
  const menu = new ContextMenu({ chrome, state: panelState, notify: (tabId) => toPanel({ kind: 'draft', tabId }), log });
  // an update Chrome downloaded is applied once no agent works in a tab (updates.mjs)
  const updates = new Updates({
    chrome,
    idle: () => sessions.owner.size === 0 || (client.status === 'update-required' && client.update === 'extension'),
    log,
  });
  // pairing through MoPilot's native host, and the button that opens MoPilot (hostPairing.mjs)
  const host = new HostPairing({
    chrome,
    client: () => client,
    claim: (c) => claim(c),
    pairing: () => readPairing(chrome),
    held: () => held,
    timers: g,
    now: () => (g.now ?? Date.now)(),
    log,
  });
  client = new Client({
    WebSocket: g.WebSocket,
    crypto: g.crypto,
    pairing: () => readPairing(chrome),
    sessions,
    // MoPilot wrote (or couldn't write) a download all of which was sent: only then does Chrome's copy go (downloads.mjs)
    downloadSaved: (chat, word) => downloads.verdict(chat, word),
    ready: sessions.restore(),
    share: shares,
    // another Chrome profile's extension replaced this connection: waits for the user, also after the worker restarts
    replacement: {
      read: async () => (await chrome.storage.session.get('replaced'))?.replaced === true,
      write: (on) => (on ? chrome.storage.session.set({ replaced: true }) : chrome.storage.session.remove('replaced')),
    },
    version: chrome.runtime.getManifest().version,
    timers: g,
    log,
    policy: () => readPolicy(chrome),
    panel: (m) => panel.receive(m),
    onStatus: (status) => {
      if (status === 'connected') host.connected();
      else panel.drop();
      toPanel({ kind: 'status', status });
      // MoPilot no longer knows the stored code (it has another secret by now): ask its host
      if (status === 'unauthorized') void host.pair().catch((error) => log("pair through MoPilot's native host", error));
      chrome.action.setBadgeText({ text: BADGE[status] ?? '' }).catch((error) => log('set the badge', error));
    },
  });

  // a download a chat's agent starts in its tab is saved by MoPilot without Chrome's Save dialog, and reported (downloads.mjs)
  const downloads = new Downloads({
    chrome,
    owner: (tabId) => sessions.owner.get(tabId),
    send: (m) => client.send(m),
    log,
    // through the one wrapper that tells another extension's frame from a failure (debuggers.mjs)
    cdp: (tabId, method, params) => sessions.debuggers.sendCommand({ tabId }, method, params),
    saves: () => client.downloadSaves,
    buffered: () => client.buffered(),
  });
  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => downloads.determining(item, suggest));
  chrome.debugger.onEvent.addListener((source, method, params) => {
    sessions.onDebuggerEvent(source, method, params);
    downloads.cdp(source, method, params);
  });
  chrome.downloads.onCreated.addListener((item) => downloads.created(item));
  // the user brought a chat's tab to the front (the agent's own tabs open in the background): MoPilot keeps it
  // open when the chat lets go of its tabs
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    const chat = sessions.owner.get(tabId);
    if (chat) client.send({ chat, method: 'chrome.tabs.onActivated', params: [tabId] });
  });
  chrome.downloads.onChanged.addListener((delta) => void downloads.changed(delta));
  chrome.debugger.onDetach.addListener((source, reason) => sessions.onDebuggerDetach(source, reason));
  chrome.tabs.onCreated.addListener((tab) => sessions.onTabCreated(tab));
  chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => sessions.onNavigationTarget(details));
  chrome.tabs.onRemoved.addListener((tabId) => {
    sessions.onTabRemoved(tabId);
    shares.pageClosed(tabId);
    void panelState.forget(tabId).catch((error) => log('forget a closed tab’s chat', error));
  });
  chrome.tabs.onReplaced.addListener((added, removed) => {
    void panelState.replace(added, removed).then(
      () => toPanel({ kind: 'tabReplaced', added, removed }),
      (error) => {
        log('keep a replaced tab’s chat', error);
        toPanel({ kind: 'tabReplaced', added, removed, failed: true });
      },
    );
  });
  chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
    sessions.onTabUpdated(tabId, change, tab);
    if (change?.url) shares.pageMoved(tabId, change.url);
  });
  // installed (or turned on for the first time): the page shows the connection coming up, as both vendors open one
  chrome.runtime.onInstalled.addListener((details) => {
    // the page as a checklist, as ChatGPT's install page is: connected, pinned, Try it
    if (details?.reason === 'install')
      sessions
        .openTab({ url: chrome.runtime.getURL('options.html#welcome') }, { focused: true })
        .catch((error) => log('open its page', error));
  });
  setSurvey(chrome, log);
  // the toolbar button (and its shortcut) opens the side panel of the tab it was clicked on, as both vendors' do; a tab
  // the user hasn't opened one on shows none (panelTab.mjs)
  perTabPanels(chrome, log);
  chrome.action.onClicked.addListener((tab) => openPanel(chrome, tab, log));
  chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name !== RECONNECT_ALARM) return;
    void connectOrPair();
    updates.apply();
  });
  chrome.runtime.onStartup.addListener(() => void connectOrPair());
  // the administrator changed the policy: connect again, so MoPilot gets the new blocked sites with the handshake
  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area === 'managed') void client.reset({ keepReplaced: true });
  });

  /** Connects, then pairs through the native host when it has no code to connect with; failures are logged. */
  function connectOrPair() {
    return holding
      .then(() => client.connect())
      .then(() => host.pair())
      .catch((error) => log("pair through MoPilot's native host", error));
  }

  /** Trades a claim code for the pairing code and keeps it; resolves with the port, or null when MoPilot refused. */
  async function claim(/** @type {{ port: number, token: string }} */ c) {
    const code = await claimPairing(g.WebSocket, c, { timers: g });
    const parsed = parsePairingCode(code);
    if (!parsed) return null;
    await chrome.storage.local.set({ pairing: code });
    await client.reset();
    return parsed.port;
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    // only this extension's own pages (the options page) pair or unpair it
    if (sender?.id !== chrome.runtime.id || !String(sender.url || '').startsWith(`chrome-extension://${chrome.runtime.id}/`)) return false;
    void answer(message, sender).then(reply, (error) =>
      reply({
        status: client.status,
        error: error instanceof Error ? error.message : String(error),
        ...(error?.code ? { code: error.code } : {}),
      }),
    );
    return true;
  });

  /** @param {any} message */
  async function answer(message, sender) {
    // the side panel's requests go to MoPilot as they are; chromePanel.cjs checks them there
    if (message?.type === 'panel') return panelRequest({ message, sender, client, admissions: sessions.admissions, panel, status, log });
    // the share page's own messages: the page proves which request it answers (shareRequests.mjs)
    if (typeof message?.type === 'string' && message.type.startsWith('share')) return shares.page(message, sender);
    if (message?.type === 'download') {
      await sessions.openTab({ url: DOWNLOAD_URL }, { focused: true });
      return status();
    }
    if (message?.type === 'update') {
      // Update extension: Chrome installs a newer version and the extension starts again with it
      const said = await updates.check();
      return { ...(await status()), ...(said ? { error: said } : {}) };
    }
    if (message?.type === 'tabChat') {
      // the chat whose tab group a tab is in, for that tab's panel to open (a tab the agent opened, or one dragged in)
      const chat = sessions.owner.get(Number(message.tabId));
      return chat && !DRAFT_CHAT.test(chat) ? { chat: { id: chat, title: sessions.chats.get(chat)?.title ?? 'MoPilot' } } : { chat: null };
    }
    if (message?.type === 'panelRepair') {
      await panelState.repair(message.tabId, true);
      return {};
    }
    if (message?.type === 'panelBind') {
      await panelState.bind(message.tabId, message.chat, message.explicit !== false);
      return {};
    }
    if (message?.type === 'panelDraft') {
      await panelState.keep(message.tabId, String(message.text));
      return {};
    }
    if (message?.type === 'takeDraft') return { text: await menu.take(message.tabId) };
    if (message?.type === 'tabNotice') {
      // a tab closed since the panel read it has no notice: said as none
      const tab = await chrome.tabs.get(Number(message.tabId)).then(
        (t) => t,
        (error) => (log('read the tab for its notice', error), null),
      );
      return { notice: tab ? await notices.of(tab.id, String(tab.url)) : null };
    }
    if (message?.type === 'retryTab') return { retried: await notices.retry(Number(message.tabId)) };
    if (message?.type === 'capture') {
      // the side panel's screenshot of the tab in front; a page Chrome keeps from extensions (chrome://, the Web Store) says so
      const tabId = Number(message.tabId);
      if (!Number.isSafeInteger(tabId)) return { error: 'Open a web page to add a screenshot of it.' };
      const data = await sessions.debuggers.capture(tabId).catch((error) => {
        log('take a screenshot for the side panel', error);
        return null;
      });
      return data ? { dataUrl: `data:image/png;base64,${data}` } : { error: "MoPilot can't take a screenshot of this page." };
    }
    if (message?.type === 'try') {
      // Try it: MoPilot opens a new chat with a sample task drafted (its text is MoPilot's, not this page's), asked on the
      // connection where there is no host to ask
      const opened =
        (await host.open('try'))?.type === 'opened' ||
        (await panel.request('try').then(
          (r) => r?.opened === true,
          () => false,
        ));
      const failed = client.status === 'connected' ? 'Update MoPilot, then try again.' : "Couldn't reach MoPilot. Open it, then try again.";
      return { ...(await status()), ...(opened ? { opened: true } : { error: failed }) };
    }
    if (message?.type === 'launch') {
      const ok = await host.launch();
      // not installed: the panel offers Download MoPilot instead (status' missing)
      return { ...(await status()), ...(ok || host.missing ? {} : { error: 'Open MoPilot from Applications.' }) };
    }
    if (message?.type === 'connect') {
      await hold(false);
      await host.connect(message.by === 'page' ? 'page' : 'user');
      return status();
    }
    if (message?.type === 'pair') {
      await hold(false);
      // Advanced: a one-time claim code MoPilot offered is traded for the pairing code; a pasted pairing code is
      // used as it is
      const offered = parseClaimCode(message.code);
      if (offered) {
        const port = await claim(offered);
        if (port !== null) return { status: client.status, port };
        return { ...(await status()), error: 'That code expired. Press Connect in MoPilot again.' };
      }
      const code = String(message.code ?? '').trim();
      const parsed = parsePairingCode(code);
      if (!parsed) return { status: client.status, error: "That isn't a MoPilot pairing code." };
      await chrome.storage.local.set({ pairing: code });
      await client.reset();
      return { status: client.status, port: parsed.port };
    }
    if (message?.type === 'useThis') {
      // another profile's extension replaced this one: the user chose this one, so it connects again (and may replace the other)
      await hold(false);
      await client.resume();
      return status();
    }
    if (message?.type === 'unpair') {
      await hold(true);
      await chrome.storage.local.remove('pairing');
      await client.reset();
      return { status: client.status };
    }
    // a page just opened shows how it is now, not as the last try left it up to half a minute ago
    if (message?.fresh) await host.reach();
    return status();
  }

  /** The connection as the page shows it. */
  async function status() {
    const pairing = await readPairing(chrome);
    return {
      status: client.status,
      port: pairing?.port ?? null,
      ...(await host.facts()),
      // which side to update while the two speak different protocol versions
      ...(client.status === 'update-required' ? { update: client.update, ...(updates.coming ? { updating: true } : {}) } : {}),
    };
  }

  // a share page an earlier run of this worker left has no request any more
  void shares.cleanup();
  void reopenPage(chrome, (url) => sessions.openTab({ url }, { focused: true })).catch((error) => log('open its page again', error));
  const ready = connectOrPair();
  return { sessions, client, downloads, panel, notices, menu, updates, shares, ready };
}
