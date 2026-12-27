// The navigation the browser_* tools share: opening an address (or back, forward, reload) behind the site checks, and the permission a redirect to another origin needs.
const { ToolError } = require('../contract/registry.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { originOf } = require('./origins.cjs');
const { normalizeUrl, oneLine } = require('./host.cjs');

/**
 * @param {{ tabs: any, grants: any, gateNavigation: (tab: any, target: string, ctx: any) => Promise<void> }} d
 * @returns {{ landed: (tab: any, r: any, target: string, ctx: any) => Promise<void>, navigateTab: (tab: any, url: string, ctx: any) => Promise<string> }}
 */
function createNavigation({ tabs, grants, gateNavigation }) {
  /** A redirect to another origin is part of the navigation that landed there: it needs its own permission. */
  const landed = async (tab, r, target, ctx) => {
    const to = originOf(r.url);
    if (!to || to === originOf(target)) return;
    try {
      await tabs.awaitUser(tab, grants.require(r.url, 'read', ctx, { offer: 'write', localAlways: false }), ctx.signal);
    } catch (e) {
      await tabs.navigate(tab, 'about:blank').catch((error) => {
        // best effort: leave the page; the permission error below is what the caller sees
        noteIgnored('leave a redirect target the user did not allow', error);
      });
      throw e;
    }
  };

  const navigateTab = async (tab, url, ctx) => {
    let r;
    let target;
    if (url === 'back' || url === 'forward' || url === 'reload') {
      target = url === 'reload' ? tab.url : tabs.historyTarget(tab, url);
      if (!target) throw new ToolError(`There is no page to go ${url} to.`, 'bad_args');
      await gateNavigation(tab, target, ctx);
      r = await tabs.history(tab, url);
    } else {
      target = normalizeUrl(url);
      await gateNavigation(tab, target, ctx);
      r = await tabs.navigate(tab, target);
    }
    if (!r.download) await landed(tab, r, target, ctx); // a download left the tab where it was: nothing landed
    return `Navigated ${tab.id} to ${oneLine(r.url, 300)}${r.title ? ` (${oneLine(r.title, 120)})` : ''}.${r.note ? ` ${r.note}` : ''}`;
  };

  return { landed, navigateTab };
}

module.exports = { createNavigation };
