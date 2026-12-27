// browser_script's definition (its schema and time limits) and the data its script workers start with, for the in-app browser and for the user's Chrome.
const { DESCRIPTION, REFERENCE, CHROME_REFERENCE } = require('./scriptDoc.cjs');

const DEFAULT_MS = 30_000;
const MAX_MS = 55_000;

const SCRIPT_SPEC = {
  policy: 'act',
  description: DESCRIPTION,
  inputSchema: {
    type: 'object',
    properties: {
      code: {
        type: 'string',
        description:
          'The body of an async function, for example: await tab.goto("https://example.com"); await tab.getByRole("link", { name: "More" }).click(); return await tab.title();',
      },
      timeoutMs: { type: 'integer', minimum: 1000, maximum: MAX_MS, description: 'How long the whole script may run (default 30000).' },
    },
    required: ['code'],
  },
};

/** The worker's start-up data: what every script session gets. */
const SESSION_INIT = { platform: process.platform, doc: REFERENCE };
/** What the user's Chrome's script sessions start with: its own reference, and the browser agent.browsers.list() names. */
const CHROME_SESSION_INIT = { platform: process.platform, doc: CHROME_REFERENCE, browser: { id: 'chrome', name: "The user's Chrome" } };

module.exports = { DEFAULT_MS, MAX_MS, SCRIPT_SPEC, SESSION_INIT, CHROME_SESSION_INIT };
