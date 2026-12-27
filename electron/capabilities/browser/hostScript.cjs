// browser_script's handler for a browser host's tools: the script's gates are the other tools' (site permission, action checks, navigation, JavaScript confirmations), asked as the script's own steps reach them.
const { runStep } = require('../contract/stepRules.cjs');
const { explained } = require('./refusals.cjs');
const { browserScript } = require('./script.cjs');

/**
 * @param {{ tabs: any, pageGate: Function, actionGate: Function, navigateTab: Function, confirmed: Function, sessions: any, jsTool: string, ids?: any, refused?: any }} d
 *   the host's own gates; `jsTool`: this browser's own JavaScript tool, whose work a script's page JavaScript is; `ids`: the tab ids a
 *   script sees (scriptIds.cjs); `refused`: which browser a refusal's advice names (refusals.cjs)
 * @returns {(args: any, ctx: any) => Promise<any>}
 */
function scriptHandler({ tabs, pageGate, actionGate, navigateTab, confirmed, sessions, jsTool, ids, refused }) {
  return async (args, ctx) => {
    // a step still waiting for the user's card when the script ends (out of time, failed) must not act after it
    const ended = new AbortController();
    const asking = { ...ctx, signal: ctx.signal ? AbortSignal.any([ctx.signal, ended.signal]) : ended.signal };
    try {
      return await browserScript(args, ctx, {
        tabs,
        gate: (tab, need) => explained(pageGate(tab, need, asking), refused),
        // the page diff after the script is for the last tab it acted on
        act: async (tab, action) => {
          const asked = await explained(actionGate(tab, asking, action), refused);
          ctx.touched = tab;
          return asked;
        },
        navigate: async (tab, url) => {
          const out = await explained(navigateTab(tab, url, asking), refused);
          ctx.touched = tab;
          return out;
        },
        // page JavaScript is the JavaScript tool's work: refused wherever that tool is, before a card asks about the site
        pageScript: (text, run) => runStep(ctx, jsTool, { text }, run),
        confirmed: (tab, summary) => explained(confirmed(asking, 'JavaScript', tab, summary, { oncePerTurn: true }), refused),
        sessions,
        ids,
      });
    } finally {
      ended.abort();
    }
  };
}

module.exports = { scriptHandler };
