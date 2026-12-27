// What the page in a frame of the app's window may not do besides what its sandbox stops: take the keyboard, or scroll what is around it.
// Pure: the cards of MCP servers, the visualizations in a chat and the previews of a file share it.

/** The frame's `allow`: its page takes the keyboard only once the person has clicked into it, not while they type elsewhere. */
export const NO_FOCUS = "focus-without-user-activation 'none'";

/** Chromium 152 knows that policy and enforces it only with this feature, which the app's own windows turn on (`enableBlinkFeatures`). */
export const NO_FOCUS_FEATURE = 'BlockingFocusWithoutUserActivation';

/**
 * Statements that go before the page's own scripts. A browser lets a frame's scrollIntoView move the document it sits in;
 * `container` keeps it to the page.
 */
export const SCROLLS_ITSELF = [
  'const page = Element.prototype, into = page.scrollIntoView;',
  'page.scrollIntoView = function (how) { into.call(this, { ...(how === false ? { block: "end" } : Object(how)), container: "nearest" }); };',
  'page.scrollIntoViewIfNeeded = function () { this.scrollIntoView({ block: "nearest", inline: "nearest" }); };',
].join(' ');
