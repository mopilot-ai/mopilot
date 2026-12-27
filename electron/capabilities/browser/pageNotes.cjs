// What a browser tool adds after its answer about the page: the page view (what the action changed in the page tree the model last read), what the action broke (pageProblems.cjs) and, once per page, that the page asks for a sign-in.
// The sign-in line costs no round trip: the page agent's tree read reports whether it met a password or one-time-code field (pageAgent.cjs tree, HostPage.readPage), so only a read the model asked for, or the page view after an action, can tell.
// A navigation that is answered with no page view (the page-diff switch off) has no read and so no line.
const { problemLines, callFailed, called, inOtherHands } = require('./pageProblems.cjs');
const { originOf } = require('./origins.cjs');
const { noteIgnored } = require('../../ignored.cjs');

/** The page's address without its fragment: one page is one such address. @param {string} url */
const pageKey = (url) => String(url).split('#', 1)[0];

/**
 * Whether the chat is shown the tool `name` now: the registry lists it for the chat (not hidden, and the chat's Host has the surface).
 * @param {{ list: (o: { chatId: string }) => { name: string }[] }} registry
 * @param {string} name
 * @returns {(chatId: string) => boolean}
 */
const shownIn = (registry, name) => (chatId) => registry.list({ chatId }).some((t) => t.name === name);

/**
 * @param {{ tabs: any, snapshots?: any, pageDiff?: () => boolean, readable: (tab: any, ctx: any) => boolean, signinTool?: ((chatId: string) => boolean) | null }} o
 *   snapshots, pageDiff: the page trees the model last read, and the switch for views (none, or off: no page view);
 *   readable: whether the tab's page may be read now (hostPageGates.cjs); signinTool: whether the chat is shown the hand-off tool of this browser (none: it is not, and no line says so)
 */
function createPageNotes({ tabs, snapshots, pageDiff, readable, signinTool }) {
  /**
   * A read of `tab` for the call `ctx`: when it met a credential field on a page the model is not yet told about, the call says so at its end.
   * @param {any} tab @param {any} ctx @param {boolean | undefined} credential
   */
  function read(tab, ctx, credential) {
    if (!credential || tab.signinNoted === pageKey(tab.url) || !signinTool?.(ctx.chatId)) return;
    tab.signinNoted = pageKey(tab.url);
    ctx.signinNote = true;
  }

  /**
   * What `say` says of the chat's tabs as the call `ctx` ends: the one the call acted on first (it may have closed since), and not one that another call may be at work in (that one's answer says it).
   * The call has done its work, or failed for its own reason: an error in here is noted and changes neither.
   * @param {any} ctx @param {(tab: any) => string[]} say
   * @returns {string[]}
   */
  function look(ctx, say) {
    try {
      const others = tabs.list(ctx.chatId).filter((/** @type {any} */ tab) => tab !== ctx.touched && !inOtherHands(tab));
      return [ctx.touched, ...others].filter(Boolean).flatMap(say);
    } catch (error) {
      noteIgnored('tell what broke in a tab', error);
      return [];
    }
  }

  /**
   * Whether the call `ctx` may tell of the page at an address: a read of it would ask nobody, or the user said yes to its site on this call's own card.
   * @param {any} ctx @returns {(url: string) => boolean}
   */
  function tellable(ctx) {
    /** @type {Map<string, boolean>} */
    const asked = new Map();
    return (url) => {
      const may = asked.get(url) ?? (readable({ url }, ctx) || !!ctx.siteAllowed?.has(originOf(url)));
      asked.set(url, may);
      return may;
    };
  }

  /**
   * The lines at the end of a call: what broke in the chat's tabs that the model does not know yet, and the sign-in line a read asked for.
   * A step of a batch (`step`) leaves what broke to the end of the batch.
   * @param {any} ctx @param {boolean} [step]
   * @returns {{ type: 'text', text: string }[]}
   */
  function after(ctx, step = false) {
    const may = tellable(ctx);
    const broke = (/** @type {any} */ tab) => {
      const lines = problemLines(tab, ctx.began, may);
      return tab === (ctx.touched ?? tabs.current(ctx.chatId)) ? lines : lines.map((line) => `In ${tab.id}: ${line}`);
    };
    const lines = step ? [] : look(ctx, broke);
    if (ctx.signinNote)
      lines.push('This page asks for a sign-in. Never type a password: hand the tab to the user with browser_request_signin.');
    ctx.signinNote = false;
    return lines.length ? [{ type: 'text', text: lines.join('\n') }] : [];
  }

  /** The call `ctx` failed: its answer is the failure, and what broke meanwhile comes with the next one. @param {any} ctx */
  function failed(ctx) {
    look(ctx, (tab) => (callFailed(tab, ctx.began), []));
  }

  /** What an action changed in the tab's page: a <page_diff> or <page_tree>, or null when it can't be read now. */
  const view = async (tab, ctx) => {
    if (!snapshots || !pageDiff?.()) return null;
    try {
      return await tabs.run(tab, async () => {
        await tabs.ready(tab, ctx.chatId);
        if (!readable(tab, ctx)) return null;
        const { filter, depth, maxChars } = snapshots.options(tab);
        const { lines, truncated, credential } = await tabs.readPage(tab, { filter, depth, ref: null, maxChars });
        read(tab, ctx, credential);
        return snapshots.update(tab, { url: tab.url, lines, truncated });
      });
    } catch {
      // the action itself succeeded: a page that can't be read now just has no diff
      return null;
    }
  };

  /**
   * The tool handler `run` as one call of the chat's: what its actions do to a page is theirs until it is answered, and a moment longer (pageProblems.cjs).
   * @template T @param {(args: any, ctx: any) => Promise<T>} run @returns {(args: any, ctx: any) => Promise<T>}
   */
  const call = (run) => async (args, ctx) => {
    const answered = called(ctx.chatId);
    try {
      return await run(args, ctx);
    } finally {
      answered();
    }
  };

  return { view, read, after, failed, call };
}

module.exports = { createPageNotes, shownIn };
