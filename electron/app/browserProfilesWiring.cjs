// What each browser profile owns in main, made as the built-in browser asks: the registry, and per profile its saved logins and site permissions.
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');
const { BrowserProfiles } = require('../capabilities/browser/profiles.cjs');
const { CredentialStore } = require('../capabilities/browser/credentialStore.cjs');
const { ImportLedger } = require('../capabilities/browser/import/cookies.cjs');
const { mkdirPrivate } = require('../platform/privateFiles.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { WebPermissions } = require('../capabilities/browser/webPermissions.cjs');
const { harnessOf } = require('./computerAccess.cjs');
const { partitionOf, profileOf } = require('../../shared/browserProfiles.mjs');

/**
 * @param {{ app: { getPath(name: string): string }, safeStorage: any, live: any, storage: () => unknown,
 *           supported: () => boolean, broadcast: (channel: string) => void,
 *           panels: () => { partitionOf(ses: any): string | null, session(partition: string): any },
 *           pages: { tabs: () => any, chatOf: (wc: any) => string | null | undefined, windows: () => any, ask: (req: any) => any } }} o
 *   panels: the built-in browser's partitions (storage.cjs)
 *   pages: the agent's tabs, the chat whose pane shows a view, the browser windows, and the native question of a page of no chat
 *   sessionPartition: the partition of a browser session, or null
 */
function createBrowserProfileWiring({ app, safeStorage, live, storage, supported, broadcast, panels, pages }) {
  const sessionPartition = (ses) => panels().partitionOf(ses);
  /** A user's view tab in a chat's pane, as WebPermissions' driver sees it: the user drives it. */
  const paneDriver = (wc) => {
    const chatId = pages.chatOf(wc);
    return chatId && live.sessions?.has(chatId) ? { chatId, tabId: '', agent: false } : null;
  };
  /** What pages of one profile may use (camera, microphone, location...): webPermissions.cjs. */
  const permissions = (file) =>
    new WebPermissions({
      file,
      driver: (wc) => pages.tabs()?.driver(wc) ?? paneDriver(wc),
      // a page the user drives in a chat's tab (an agent's, or a view tab in its pane) asks on that chat's card; a tab of no chat, on a native dialog
      ask: (req) =>
        req.chatId
          ? live.computerUse.broker.ask(
              req.chatId,
              'browserPermission',
              {
                harness: harnessOf(live)(req.chatId),
                origin: req.origin,
                permissions: req.permissions,
              },
              { signal: null },
            )
          : pages.ask(req),
      note: (chatId, text) => pages.tabs()?.change(chatId, text),
      // a frame's link to an app: the pane offers "Open in app"
      external: (wc, url) => pages.windows()?.external(wc, url),
    });
  const dir = () => path.join(app.getPath('userData'), 'capabilities');
  /** @type {InstanceType<typeof BrowserProfiles> | null} */
  let registry = null;
  const profiles = () =>
    (registry ??= new BrowserProfiles({
      dir: dir(),
      supported,
      storage,
      journal: () => live.orchestrator?.journal,
      onChange: () => broadcast('browser:profilesChanged'),
    }));
  const quietly = (read) => {
    try {
      return read();
    } catch (error) {
      noteIgnored("name a chat's browser profile", error);
      return '';
    }
  };
  /** profile id or 'default' -> its store */
  const stores = new Map();
  /** profile id or 'default' -> its site permissions */
  const policies = new Map();
  /** profile id -> what imports wrote into it; one each, since it orders an import's writes and a removal's */
  const ledgers = new Map();
  const file = (id, name, shared) => (id === 'default' ? path.join(dir(), shared) : path.join(profiles().folder(id), name));
  const loginStore = (id = 'default') => {
    let store = stores.get(id);
    if (!store) stores.set(id, (store = new CredentialStore({ file: file(id, 'logins.json', 'browser-logins.json'), safeStorage })));
    return store;
  };
  /**
   * The profile a page is in: a webContents, or the agent tab's backend that holds one (localBackend.cjs). A chat's own
   * storage keeps its logins with the shared profile's.
   */
  const profileOfPage = (page) => profileOf(sessionPartition((page.contents ?? page).session)) ?? 'default';
  const permissionsFile = (id = 'default') => file(id, 'permissions.json', 'browser-web-permissions.json');
  const pagePermissions = (id = 'default') => {
    let policy = policies.get(id);
    if (!policy) policies.set(id, (policy = permissions(permissionsFile(id))));
    return policy;
  };
  return {
    profiles,
    loginStore,
    loginsFor: (wc) => loginStore(profileOfPage(wc)),
    /** What the agent's tab list says about profiles (hostTabTools.cjs); a list that can't be read says nothing. */
    agentText: {
      // a tab's backend: only a page of this app's own has a session (localBackend.cjs)
      tag: (backend) => quietly(() => (backend?.contents?.session ? profiles().tag(sessionPartition(backend.contents.session)) : '')),
      footer: (chatId) => quietly(() => profiles().footer(chatId)),
    },
    pagePermissions,
    /** The policy of a new session: its profile's, and the shared one for a chat's own storage. */
    permissionsOf: (partition) => pagePermissions(profileOf(partition) ?? 'default'),
    permissionsFile,
    /** The partition a new tab gets: the one asked for, else the one its chat uses. */
    partitionFor: (requested, chatId) => requested ?? profiles().partitionFor(chatId),
    /** Whether a profile partition is one of the registry's. */
    exists: (partition) => profiles().has(profileOf(partition)),
    partitions: () =>
      profiles()
        .list()
        .map((p) => partitionOf(p.id)),
    /** The partition of a page's session as the pane is told it; nothing while there are no profiles. */
    pagePartition: (ses) => {
      try {
        const partition = sessionPartition(ses);
        return partition && profiles().nameOf(partition) ? partition : null;
      } catch (error) {
        noteIgnored("name a page's browser profile", error);
        return null;
      }
    },
    /** Where an import into a profile writes (import/importer.cjs); null once the profile is deleted. */
    importTarget: (id) => {
      if (!profiles().has(id)) return null;
      let ledger = ledgers.get(id);
      if (!ledger) {
        mkdirPrivate(profiles().folder(id));
        ledgers.set(id, (ledger = new ImportLedger({ file: path.join(profiles().folder(id), 'imports.json') })));
      }
      return { session: () => panels().session(partitionOf(id)), logins: () => loginStore(id), ledger };
    },
    /** A deleted profile's logins, permissions and import ledger, and what was cached of them. */
    forget: (id) => {
      stores.delete(id);
      policies.delete(id);
      ledgers.delete(id);
      fs.rmSync(profiles().folder(id), { recursive: true, force: true });
    },
    /** Once, before any browser session exists. */
    sweep: () => {
      try {
        profiles().sweep(app.getPath('sessionData'));
      } catch (error) {
        noteIgnored("remove deleted browser profiles' data", error);
      }
    },
    /** A deleted chat's choice goes with it. */
    dropChat: (receipt) => {
      try {
        profiles().dropChat(receipt.chatId);
      } catch (error) {
        noteIgnored("forget a deleted chat's browser profile", error);
      }
    },
  };
}

module.exports = { createBrowserProfileWiring };
