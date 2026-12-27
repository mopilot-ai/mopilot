// The one list of the browser hosts an app has: this Mac's in-app browser, each Host's browser (tabsByHost.cjs) and the user's Chrome over the relay.
const { LOCAL_HOST, CHROME_HOST } = require('./hostTabKey.cjs');

/**
 * Every browser host as [hostId, tabs], this Mac's first: what a chat's hold on a tab is found in (userTurn.cjs) and the
 * chat's tab view is read from (agentTabs.cjs). A host that has no tabs yet is left out. A new kind of host is added here and nowhere else.
 * @param {{ browserTabs?: any, hostTabs?: { entries(): [string, any][] } | null, chromeRelay?: { tabs: any } | null }} o
 * @returns {[string, any][]}
 */
function browserHostEntries({ browserTabs, hostTabs, chromeRelay }) {
  /** @type {[string, any][]} */
  const out = [];
  if (hostTabs) out.push(...hostTabs.entries());
  else if (browserTabs) out.push([LOCAL_HOST, browserTabs]);
  if (chromeRelay) out.push([CHROME_HOST, chromeRelay.tabs]);
  return out.filter(([, tabs]) => tabs);
}

module.exports = { browserHostEntries };
