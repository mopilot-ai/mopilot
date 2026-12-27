// browser_script's text for the in-app browser and for the user's Chrome, built from the same pieces: the outline the model is shown in its schema, and the whole API a script reads with browser.documentation().

/** What differs between the browsers a script drives: how it is named, what the tab ids are, and how long its tabs live. */
const HOSTS = Object.freeze({
  iab: {
    where: 'the MoPilot built-in browser',
    others: 'browser',
    call: 'browser_script',
    ids: '',
    life: {
      full: "Tabs this tool opens implicitly or with tabs.new are temporary, as are tabs or windows pages open from temporary tabs: unmarked tabs close when your turn ends, except the turn's result tab. Use await tab.markDeliverable() on each tab the user asks to keep for a later message before your turn ends and before promising it will stay open. Use markHandoff() when the user must continue in the tab themselves. Do not mark temporary working tabs unless the user asks to keep them.",
      short:
        "Tabs opened implicitly or with tabs.new are temporary, as are tabs or windows pages open from temporary tabs: unmarked tabs close when your turn ends, except the turn's result tab. await tab.markDeliverable() on each tab the user asks to keep for a later message, before your turn ends and before promising it stays open; markHandoff() when the user must continue in the tab themselves.",
    },
    single: 'browser_navigate, browser_computer and browser_read_page',
  },
  chrome: {
    where: "the user's Chrome",
    others: 'Chrome',
    call: 'script',
    ids: " Tab ids are Chrome's own numbers, as tabs_context_mcp lists them: tab.id, tabs.get(id) and tabs.list() use them, and a tab outside this chat's group is refused.",
    life: {
      full: "Tabs stay in this chat's tab group when your turn ends, opened or not by the script; tab.close() removes one. markDeliverable() keeps a tab open in Chrome when the chat is released; use markHandoff() when the user must continue in the tab themselves.",
      short:
        "Tabs stay in this chat's group when your turn ends; tab.close() removes one. markHandoff() when the user must continue in the tab themselves.",
    },
    single: 'navigate, computer and read_page',
  },
});

/** The first line: what the tool does and how its code runs, as the full reference words it. */
const fullRun = (h) =>
  `Run JavaScript that drives this chat's tabs in ${h.where} with a Playwright-style API, many steps in one call. The code is the body of an async function: use await, and return a value or end with an expression to get it back (as JSON). It runs sandboxed with only these globals: tab (the chat's current tab; one opens if there is none), browser and tabs, console (console.log output is returned), sleep(ms). There is no require, process, fetch or setTimeout. Top-level let/const/var, function and class declarations stay for the next ${h.call} call in this turn (reassign them rather than redeclaring); tab is the chat's current tab at the start of each call. The turn's end, a stop or a script timeout clears them. Site permission, read-only sites, take over and JavaScript confirmations apply as for the other ${h.others} tools.`;
const shortRun = (h) =>
  `Run JavaScript that drives this chat's tabs in ${h.where} with a Playwright-style API, many steps in one call. The code is an async function body: use await, and return a value (as JSON). Only these globals exist: tab (the chat's current tab; one opens if there is none), browser, tabs, console (console.log is returned), sleep(ms); no require, process, fetch or setTimeout. Top-level declarations stay for the next ${h.call} call this turn (reassign, don't redeclare); the turn's end, a stop or a timeout clears them. Site permission, read-only sites, take over and JavaScript confirmations apply as for the other ${h.others} tools.`;
const fullTabs = (h) =>
  `tabs: new({ url }), list(), selected(), get(id). tab: goto(url), back(), forward(), reload(), close(), title(), url(), select(), screenshot({ clip: { x, y, width, height }, fullPage }) (images are attached to the result), getJsDialog() → { type, message, accept(text?), dismiss() } or undefined, markDeliverable(), markHandoff(), dev.logs().${h.ids} ${h.life.full}`;
const shortTabs = (h) =>
  `tabs: new({ url }), list(), selected(), get(id). tab: goto(url), back(), forward(), reload(), close(), title(), url(), select(), screenshot({ clip, fullPage }), getJsDialog(), markDeliverable(), markHandoff(), dev.logs().${h.ids} ${h.life.short}`;

/** The whole API, which a script reads with `await browser.documentation()` (the description keeps its outline). */
const referenceOf = (h) =>
  [
    fullRun(h),
    fullTabs(h),
    `tab.playwright (its methods are also on tab): locator(selector) (CSS; xpath=, text=, id=, data-testid=, nth=, visible= and aria-ref=ref_N from domSnapshot(); chain with >>), getByRole(role, { name, exact, checked, level, ... }), getByText, getByLabel, getByPlaceholder, getByAltText, getByTitle, getByTestId, frameLocator(selector), domSnapshot() (an outline with refs), waitForLoadState({ state }), waitForURL(url | glob | RegExp), waitForTimeout(ms), evaluate(fn, arg) (page JavaScript; the user confirms it unless the chat has Full access).`,
    `Locator: click({ button, modifiers, position, force, delay, messageKind }), dblclick(), hover(), fill(value), clear(), type(text), pressSequentially(text), press(key, { delay, messageKind }), check(), uncheck(), setChecked(bool), selectOption(value | { label, value, index } | list), focus(), scrollIntoViewIfNeeded(), waitFor({ state }), screenshot(), count(), all(), first(), last(), nth(i), filter({ hasText, hasNotText, has, hasNot, visible }), and(), or(), locator(), getBy*(), innerText(), textContent(), innerHTML(), getAttribute(name), inputValue(), allTextContents(), allInnerTexts(), isVisible(), isHidden(), isEnabled(), isDisabled(), isChecked(), isEditable(), boundingBox(). There is no locator.evaluate() or evaluateAll(): to read every match (an href, say), run tab.evaluate(() => Array.from(document.querySelectorAll(selector)).map((el) => el.getAttribute("href"))). Actions wait (timeoutMs, default 10000) for exactly one visible, enabled element that nothing covers; a locator matching several elements fails, so use first(), nth() or filter(). A click or press that sends a message to a person takes messageKind: "ordinary" or "commits" (like message_kind on browser_computer; omitted asks the user every time).`,
    `Raw input in viewport CSS pixels: tab.cua.click({ x, y, button }), double_click, move, scroll({ x, y, scrollX, scrollY }), type({ text }), keypress({ keys }), drag({ path }); tab.mouse and tab.keyboard as in Playwright. delay (ms, up to 30000) on click or press holds the button or keys down that long (press and hold); a stop or the end of the turn lets go.`,
    `To check many records, extract the fields you need (innerText() is shorter than domSnapshot()) and compute counts, sums, date differences and record-by-record comparisons in the script; return what it found with the values it used, not whole pages to compare by eye. timeoutMs bounds the whole script (default 30000, at most 55000). A failure names the script line. For a single step, ${h.single} are simpler.`,
  ].join('\n');

/** What the model is shown: the rules in full, the API as an outline (G2: every schema is in every request) and the reference's last two lines. */
const descriptionOf = (h) =>
  [
    shortRun(h),
    shortTabs(h),
    "tab.playwright (its methods are also on tab) is Playwright's Page: locator(selector) (CSS, xpath=, text=, aria-ref=ref_N from domSnapshot()), getByRole and the other getBy*, frameLocator, domSnapshot() (an outline with refs), waitForLoadState, waitForURL, evaluate(fn, arg) (page JavaScript; the user confirms it unless the chat has Full access). Locators act as in Playwright and wait (timeoutMs, default 10000) for exactly one visible, enabled element that nothing covers: use first(), nth() or filter() when several match. No locator.evaluate/evaluateAll: read all matches with tab.evaluate(() => Array.from(document.querySelectorAll(sel)).map(...)). await browser.documentation() returns the whole API.",
    ...referenceOf(h).split('\n').slice(-2),
  ].join('\n');

/** The outline kept for a browser that has the other tools' names beside it: the host's own facts in as few words as the API allows. */
const compactOf = (h) =>
  [
    `Run JavaScript that drives this chat's tabs in ${h.where} with a Playwright-style API: many steps in one call. The code is an async function body: use await, return a value (as JSON). Globals: tab (the current tab), browser, tabs, console, sleep(ms); no require, process or fetch. Top-level declarations stay for the next call this turn; the turn's end, a stop or a timeout clears them. Site permission, read-only sites, take over and JavaScript confirmations apply as for the other ${h.others} tools.`,
    `tabs: new({ url }), list(), selected(), get(id). tab: goto, back, forward, reload, close, title, url, screenshot, markHandoff, locator and the getBy* locators, evaluate(fn) (page JavaScript, which the user confirms unless the chat has Full access).${h.ids} ${h.life.short} Locators wait for exactly one visible, enabled element: use first(), nth() or filter(). await browser.documentation() returns the whole API.`,
  ].join('\n');

const REFERENCE = referenceOf(HOSTS.iab);
const DESCRIPTION = descriptionOf(HOSTS.iab);
/** The user's Chrome's script tool: the same pieces, kept near 1,200 characters (the rest is in browser.documentation()). */
const CHROME_REFERENCE = referenceOf(HOSTS.chrome);
const CHROME_DESCRIPTION = compactOf(HOSTS.chrome);

module.exports = { REFERENCE, DESCRIPTION, CHROME_REFERENCE, CHROME_DESCRIPTION };
