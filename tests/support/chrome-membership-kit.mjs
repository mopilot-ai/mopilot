// Socket-free membership fixture: real Sessions, ChromeRelay, ChromeLink and shared host over an in-memory transport.
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { fakeChromeApi } from './chrome-extension-kit.ts';
import { Sessions } from '../../electron/chrome-extension/src/sessions.mjs';
import { ShareRequests } from '../../electron/chrome-extension/src/shareRequests.mjs';
const require = createRequire(import.meta.url);
const { ChromeRelay, ChromeLink } = require('../../electron/capabilities/browser/chromeRelay.cjs');
const { chromeBrowserTabs } = require('../../electron/capabilities/browser/chromeHost.cjs');

/**
 * `capabilities`: what the extension reported (chromeExtensionTransport.cjs), as the chat's link carries it.
 * @param {{ memberships?: boolean, capabilities?: string[] }} [o]
 */
export function world({ memberships = true, capabilities = ['panel-tab-admission-v1', 'panel-tab-mentions-v1', 'tab-request-v1'] } = {}) {
  const chrome = fakeChromeApi();
  const messages = [];
  const ports = new Map();
  const options = {
    chrome,
    send: (message) => {
      messages.push(structuredClone(message));
      ports.get(message.chat)?.emit('message', JSON.stringify(message));
    },
    storage: chrome.storage.session,
    log: () => {},
  };
  let sessions = new Sessions(options);
  // the agent's requests for a tab (share.* messages), served by the extension's own module
  let shares = new ShareRequests({ chrome, sessions, send: options.send, log: () => {} });
  const relay = new ChromeRelay({
    openPage: () => {
      throw Error('No browser in this probe');
    },
  });
  // Only transport and connection establishment are replaced, as chromeExtension.cjs replaces them: calls at the same time share one connection. No socket is opened.
  relay.openLink = async (chat) => {
    const ws = /** @type {any} */ (new EventEmitter());
    ws.open = true;
    ws.send = (text) => {
      const message = { ...JSON.parse(text), chat };
      const reply = (r) => ws.emit('message', JSON.stringify(r));
      if (String(message.method).startsWith('share.')) void shares.handle(message, reply);
      else void sessions.handle(message, reply, memberships);
    };
    ws.close = () => {
      ws.open = false;
      ws.emit('close', 1000, 'closed');
    };
    const link = new ChromeLink(chat, ws, 1000, { memberships, capabilities });
    ports.set(chat, ws);
    await sessions.open(chat, { receipts: memberships });
    relay.adopt(chat, link);
    return link;
  };
  // what main knows of the connected extension (ExtensionPeer.can)
  /** @type {any} */ (relay).peer = { open: true, can: (name) => capabilities.includes(name) };
  const tabs = chromeBrowserTabs({ relay, images: { fromBuffer: (b) => b }, titleOf: () => 'Fix the login' });
  const ids = (chat) =>
    tabs
      .list(chat)
      .map((tab) => tab.wc.tabId)
      .sort();
  const move = (tabId, groupId) => {
    const tab = chrome.tabsById.get(tabId);
    tab.groupId = groupId;
    sessions.onTabUpdated(tabId, { groupId }, { ...tab });
  };
  const w = {
    chrome,
    sessions,
    shares,
    relay,
    tabs,
    ids,
    move,
    messages,
    ports,
    restart: async () => {
      sessions = new Sessions(options);
      shares = new ShareRequests({ chrome, sessions, send: options.send, log: () => {} });
      await sessions.restore();
      w.sessions = sessions;
      w.shares = shares;
      return sessions;
    },
  };
  return w;
}
