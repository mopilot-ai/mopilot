// browser_computer's wait for something: until_text, until_text_gone or until_url, polled in short turns on the tab so nothing else waits behind it.
const { ToolError } = require('../contract/registry.cjs');
const { mayAct, stopped } = require('../contract/actionGuard.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { oneLine } = require('./host.cjs');
const { frameByOwner } = require('./hostPage.cjs');
const { acted } = require('./pageProblems.cjs');
const { sleep } = require('./hostToolArgs.cjs');

/** How long the look after the last sleep may take, when the limit is used up. */
const FINAL_MS = 100;
const KINDS = ['until_text', 'until_text_gone', 'until_url'];
/** How long a wait waits when `duration` is left out, and the most it may. */
const DEFAULT_S = 10;
const MAX_S = 30;
/** The pause between two looks at the page. */
const POLL_MS = 200;
/** How many cross-origin frames deep the text is looked for. */
const MAX_FRAME_DEPTH = 8;
/** A look that failed because the page was changing: the next one tries again (a refusal is not one of these). */
const TRANSIENT = new Set(['page_changed', 'failed']);
const LATE = Symbol('late');

/**
 * What a wait names: { kind, value }, or null for a plain wait. Only one condition may be given.
 * @param {any} args
 * @returns {{ kind: string, value: string } | null}
 */
function conditionOf(args) {
  const named = KINDS.filter((k) => args[k] !== undefined && args[k] !== null);
  if (!named.length) return null;
  if (named.length > 1) throw new ToolError(`Give one of ${KINDS.join(', ')} to wait, not several.`, 'bad_args');
  const [kind] = named;
  const value = String(args[kind]);
  if (!value.trim()) throw new ToolError(`${kind} needs some text.`, 'bad_args');
  return { kind, value };
}

/** The seconds a wait with a condition may take. */
const limitOf = (args) => Math.max(0, Math.min(MAX_S, Number(args.duration ?? DEFAULT_S) || 0));

/**
 * Whether the page's visible text holds `text`, in its frames too (those the agent reads: the ones read_page follows).
 * @param {any} host the browser host @param {any} tab @param {string} text
 */
async function pageHasText(host, tab, text) {
  const visit = async (sessionId, depth) => {
    const out = await tab.agent('hasText', { text }, sessionId);
    if (out.found) return true;
    if (depth >= MAX_FRAME_DEPTH) return false;
    for (const owner of out.frames) {
      const frame = await frameByOwner(host, tab, sessionId, owner);
      if (frame && (await visit(frame.sessionId, depth + 1))) return true;
    }
    return false;
  };
  return visit('', 0);
}

/** How a finished wait reads, per condition: [met, already so, not met in time]. */
const WORDS = {
  until_text: [
    (v, s) => `Met: ${v} appeared after ${s}.`,
    (v) => `Already so: ${v} was on the page.`,
    (v, s) => `Not met in ${s}: ${v} did not appear.`,
  ],
  until_text_gone: [
    (v, s) => `Met: ${v} went away after ${s}.`,
    (v) => `Already so: ${v} was not on the page.`,
    (v, s) => `Not met in ${s}: ${v} is still on the page.`,
  ],
  until_url: [
    (v, s) => `Met: the address holds ${v} after ${s}.`,
    (v) => `Already so: the address held ${v}.`,
    (v, s) => `Not met in ${s}: the address does not hold ${v}.`,
  ],
};

/**
 * @param {{ tabs: any, pageGate: (tab: any, need: string, ctx: any) => Promise<void>, checkPage: (tab: any, need: string, ctx: any) => unknown, status: (tab: any) => string }} d
 * @returns {(tab: any, args: any, ctx: any) => Promise<string>} browser_computer's wait: the answer's text
 */
function createPageWait({ tabs, pageGate, checkPage, status }) {
  /** A wait for a condition: how it ended. */
  const until = async (tab, { kind, value }, seconds, ctx) => {
    let cancelled = false;
    /** One look, alone on the tab: whether the condition holds now (null: could not tell, the page was changing). Refusals end the wait. */
    const look = (first) =>
      tabs.run(tab, async () => {
        if (cancelled) return null;
        // the same checks as any action on the tab: a dialog, a take-over, a hand-over to the user and a closed tab refuse here
        await tabs.ready(tab, ctx.chatId);
        if (first) await pageGate(tab, 'read', ctx);
        else checkPage(tab, 'read', ctx);
        try {
          const present = kind === 'until_url' ? String(tab.url).includes(value) : await pageHasText(tabs, tab, value);
          return kind === 'until_text_gone' ? !present : present;
        } catch (e) {
          if (e instanceof ToolError && !TRANSIENT.has(e.code)) throw e;
          if (e instanceof ToolError) return null;
          noteIgnored('look at the page while waiting for it', e);
          return null;
        }
      });
    const [met, already, late] = WORDS[kind];
    const said = JSON.stringify(oneLine(value, 80));
    /** Stop, or a turn that ended, ends the wait at once. */
    const alive = () => {
      if (ctx.signal?.aborted || !mayAct()) throw stopped('the wait for the page ended');
    };
    const took = (since) => `${((Date.now() - since) / 1000).toFixed(1)} s`;
    // the first look may ask the user about the site: the limit counts from after it
    if ((await look(true)) === true) return `${already(said)} ${status(tab)}`;
    alive();
    acted(tab); // what the page does while the agent waits for it is told as an action's (pageProblems.cjs)
    const began = Date.now();
    const end = began + seconds * 1000;
    while (Date.now() < end) {
      await sleep(Math.min(POLL_MS, end - Date.now()), ctx.signal);
      alive();
      // the last look still happens when the sleep used up the limit: text that came in the last interval counts
      const budget = Math.max(end - Date.now(), FINAL_MS);
      let timer;
      const one = look(false);
      const got = await Promise.race([
        one,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(LATE), budget);
        }),
      ]).finally(() => clearTimeout(timer));
      if (got === LATE) {
        // a look the limit overtook may fail later: nobody waits for it
        one.catch((e) => noteIgnored('a look at the page after the wait ended', e));
        break;
      }
      if (got === true) return `${met(said, took(began))} ${status(tab)}`;
    }
    cancelled = true;
    alive();
    return `${late(said, `${seconds} s`)} ${status(tab)}`;
  };

  return async (tab, args, ctx) => {
    const cond = conditionOf(args);
    if (cond) return until(tab, cond, limitOf(args), ctx);
    // seconds only, and the tab's queue is not held
    const s = Math.max(0, Math.min(MAX_S, Number(args.duration ?? 1)));
    acted(tab);
    await sleep(s * 1000, ctx.signal);
    return `Waited ${s} second${s === 1 ? '' : 's'}. ${status(tab)}`;
  };
}

module.exports = { createPageWait, conditionOf, limitOf, pageHasText, KINDS };
