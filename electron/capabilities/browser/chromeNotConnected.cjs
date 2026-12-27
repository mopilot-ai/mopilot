// What the agent reads when the user's Chrome did not connect in time (chromeExtension.cjs): what stands in the way, and what the user does next.
const { ToolError } = require('../contract/registry.cjs');

/**
 * @param {{ absent: string | null, connectMs: number, offers: { declined: boolean }, page: { host: boolean }, x: { installHint?: string | null } }} channel the extension's channel, at the end of a wait
 *   absent: the extension is 'missing' from the Chrome profile MoPilot uses, or turned 'off' there; installHint: where the extension is installed from;
 *   page.host: it pairs through its native host (macOS, Windows), which MoPilot asks the user about; without one the user goes on in Chrome (#6654);
 *   offers.declined: the user answered that question with Not now, and it isn't asked again by itself
 * @param {boolean} paired whether the extension ever connected
 */
function reasonOf({ absent, connectMs, offers, page, x }, paired) {
  const install = x.installHint ? ` ${x.installHint}` : '';
  if (absent === 'missing')
    return `MoPilot's Chrome extension isn't installed in the Chrome profile MoPilot uses, so there is nothing to pair yet. Install it there, then try again.${install}`;
  if (absent === 'off')
    return "MoPilot's Chrome extension is turned off in the Chrome profile MoPilot uses. Turn it on in chrome://extensions, then try again.";
  if (!paired && offers.declined)
    return "The user answered Not now when MoPilot asked to connect Chrome. Go on without it, or ask them to press Connect in MoPilot's Settings → Browser.";
  if (!paired) {
    const user = page.host
      ? `which connects by itself. The user only has to click Allow in MoPilot's "Allow Chrome to connect?" dialog, which comes to the front, not in Chrome`
      : 'which waits for the user. They only have to press Connect there, in Chrome (in an older version of the extension it is Pair, under Advanced); MoPilot asks nothing itself';
    return `MoPilot's Chrome extension isn't paired. MoPilot opened the extension's page in Chrome, ${user}; once they have, try again. If Chrome showed no such page, the extension isn't installed.${install}`;
  }
  return `MoPilot's Chrome extension did not connect within ${Math.round(connectMs / 1000)} s. Make sure Chrome is open and the MoPilot extension is turned on in chrome://extensions, then try again.${install}`;
}

/** The not_connected error at the end of a wait for the extension. @param {Parameters<typeof reasonOf>[0]} channel @param {boolean} paired */
const notConnected = (channel, paired) => new ToolError(`Your Chrome isn't connected: ${reasonOf(channel, paired)}`, 'not_connected');

module.exports = { notConnected };
