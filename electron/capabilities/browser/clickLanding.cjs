// Where a click on a ref goes: a control that is covered, disabled or hidden gets a moment to become clickable, and is then not clicked. The answer says why (the click would hit what is in front, or nothing).
const { ToolError } = require('../contract/registry.cjs');
const { mayAct, stopped } = require('../contract/actionGuard.cjs');
const { oneLine } = require('./host.cjs');
const { sleep } = require('./hostToolArgs.cjs');

/** How long a control gets (a dialog fading out, a button enabled a moment later), and the pause between two looks. */
const LANDING = { waitMs: 1000, lookMs: 100 };

/**
 * Why a click at `p` would not reach the control, or '' when it would. The cover case offers the coordinates, so clicking what is in front
 * on purpose (an overlay the page built for it) stays one call away through the action gate.
 * @param {import('./host.cjs').PagePoint} p @param {string | null | undefined} ref
 */
function barred(p, ref) {
  const what = `${ref}${p.name ? ` ${JSON.stringify(oneLine(p.name, 80))}` : ''}`;
  if (p.bar === 'hidden') return `${what} is not shown on the page now.`;
  if (p.bar === 'disabled') return `${what} is disabled.`;
  if (p.bar === 'covered')
    return `${oneLine(p.cover, 100)} is in front of ${what}. Close or move it, or click (${Math.round(p.x)}, ${Math.round(p.y)}) to click what is in front.`;
  return '';
}

/**
 * The point a click on `target` goes to, or a refusal that says why there is none. Coordinates click where they say.
 * @param {any} tabs the browser host @param {any} tab @param {{ ref?: string | null, coordinate?: unknown }} target
 * @param {{ chatId: string, signal?: AbortSignal | null }} ctx
 * @returns {Promise<import('./host.cjs').PagePoint>}
 */
async function landingPoint(tabs, tab, target, ctx) {
  const end = Date.now() + LANDING.waitMs;
  for (;;) {
    // every look passes an action's own checks: a take-over, a dialog or a hand-over to the user meanwhile refuses here
    const p = await tabs.point(tab, await tabs.ready(tab, ctx.chatId, { input: true }), target, { hit: true });
    const why = barred(p, target.ref);
    if (!why) return p;
    if (Date.now() >= end) throw new ToolError(`Not clicked: ${why}`, 'not_clickable');
    await sleep(LANDING.lookMs, ctx.signal);
    if (ctx.signal?.aborted || !mayAct()) throw stopped('the click');
  }
}

module.exports = { landingPoint, LANDING };
