// DO_NOT_TRACK (consoledonottrack.com): when set, the app sends nothing that names an install or an account to the MoPilot service.
/**
 * DO_NOT_TRACK=1 or true: no usage data, no install ping, no crash upload, and update checks that name no install and carry no token.
 * @param {NodeJS.ProcessEnv} env
 */
const doNotTrack = (env) => env.DO_NOT_TRACK === '1' || env.DO_NOT_TRACK === 'true';

module.exports = { doNotTrack };
