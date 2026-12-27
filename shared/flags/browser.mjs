// Built-in browser and Chrome channel flags (shared.browser.*): append new definitions here (docs/shared-files.md "Feature flags").
import { kill } from './helpers.mjs';

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['shared.browser'];

export const DEFS = [
  kill('shared.browser.extension', "the user's Chrome as a browser channel through the browser extension"),
  kill('shared.browser.panelCdp', 'the browser pane driven over CDP'),
  kill('shared.browser.parityTools', 'the native-shaped browser tools'),
  kill('shared.browser.devPreview', 'dev-server previews in the browser pane'),
  kill('shared.browser.agentCursor', "the agent's cursor drawn in the browser pane"),
  kill(
    'shared.browser.webmcp',
    "the tools a page publishes for agents (WebMCP, #3571 G6): the page API in the built-in browser's pages, and browser_page_tools / browser_page_tool (chrome_* in the user's Chrome) on every harness",
  ),
  {
    key: 'shared.browser.turnTrace',
    default: true,
    owner: 'browser',
    remove: '2027-06-30',
    mode: 'kill',
    description:
      'the turn trace (#3571 G5), recorded only while the user has "Record turn replays" on: a browser turn\'s frames, actions, HAR and console in the chat\'s folder, and Replay on the turn',
  },
  kill('shared.browser.viewTabs', "the pane's tabs are main-owned WebContentsViews; off, the pane hosts <webview> guests as before"),
  kill(
    'shared.browser.import',
    "importing bookmarks, history and cookies from the user's other browsers into the pane (Settings → Browser)",
  ),
  kill(
    'shared.browser.loginAssist',
    'the built-in browser offers saved logins under sign-in fields and asks to save a password the user signs in with',
  ),
  kill(
    'shared.browser.systemPasskeys',
    "the built-in browser's passkey requests go to macOS's own sheet when the package holds the entitlement (docs/iab-passkeys.md)",
  ),
  kill(
    'shared.browser.siteRiskRemote',
    "the built-in browser's site risk classes may also ask a remote host-hash check (MOPILOT_SITE_RISK_URL): off by default",
    { default: false },
  ),
  kill(
    'shared.browser.chromeRelay',
    "B2 step 1 (design D5): MoPilot's own CDP relay to the Playwright Extension serves the user's Chrome to the native-shaped tools (app/chromeRelay.cjs, read at startup); off by default, turned on in an unpackaged build with MOPILOT_FLAGS for the comparison runs",
    { default: false },
  ),
  kill(
    'shared.browser.chromeExtension',
    "B2 step 2 (design D5): MoPilot's own Chrome extension (electron/chrome-extension) is the channel instead of the relay, for every harness (app/chromeRelay.cjs, read at startup); off by default until it ships in the Web Store",
    { default: false },
  ),
  kill(
    'shared.browser.chromeExtensionByDefault',
    "with both switches off, sessions whose harness has no Chrome controller of its own (ACP, managed Codex threads, Claude without Claude in Chrome) get the chrome_* tools over MoPilot's extension wherever the build ships it (#1483)",
  ),
  kill(
    'shared.browser.chromeExtensionAutoAdd',
    'a packaged build offers its Chrome extension to Google Chrome through the External Extensions preference (#1632); off removes the file',
  ),
  kill(
    'shared.browser.chromePageTree',
    "chrome_navigate and a chrome_computer click also return the page's interactive elements (#1699 round trips), for every harness (BU A/B: Claude -19% calls, -42% chars; Codex 15/20 -> 19/20, median 25.5 -> 21.3 s, +25% chars)",
  ),
  kill(
    'shared.browser.chromePageDiff',
    'every chrome_* action (type, key, scroll, form input, drag, upload as well as navigate and click) also returns what it changed on the page, as the built-in browser does: a page diff, or the interactive tree for a page not read yet; replaces the tree after navigate and a click; off: as before',
  ),
  kill(
    'shared.browser.chromePageText',
    "chrome_navigate and a chrome_computer click also return the start of the page's visible text (about 1.5k characters), so reading a mail or an article takes no get_page_text step (#3810 BU: 10 read steps after navigate or click in one task); off by default until the A/B on calls and tokens per task",
    { default: false },
  ),
];
