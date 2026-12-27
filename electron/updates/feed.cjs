// Read stable updates from GitHub's static manifest; restricted channels retain MoPilot's authenticated feed.
const { STABLE_FEED_URL, selectStableUpdate, isHttpsUrl } = require('../../shared/stableUpdates.cjs');
const { statusFailure, unreachableFailure } = require('./download.cjs');
const { messageOf } = require('../ignored.cjs');
const { validateRollbackOffer } = require('../../shared/releaseRollback.cjs');

async function readFeedReply({ url, channel, version, stagedVersion, platform, arch, installId, headers, fetch }) {
  const stable = channel === 'stable';
  const target = stable ? STABLE_FEED_URL : url;
  const res = await fetch(target, {
    headers: { accept: 'application/json', ...(stable ? {} : headers) },
    cache: 'no-cache',
    signal: AbortSignal.timeout(60_000),
  }).catch((error) => {
    throw new Error(unreachableFailure('Update check', target, error));
  });
  if (!stable && res.status === 204) return null;
  if (!res.ok) throw new Error(statusFailure('Update check', target, res.status));
  const b = await res.json().catch((error) => {
    throw new Error(`Update check failed: ${new URL(target).host} sent an update feed that could not be read (${messageOf(error)}).`);
  });
  if (stable) return selectStableUpdate(b, { version, stagedVersion, platform, arch, installId });
  if (!isHttpsUrl(b?.url)) throw new Error(`The update feed returned no ${platform === 'win32' ? 'installer' : 'update file'}`);
  const update = {
    url: b.url,
    name: String(b.name || ''),
    notes: String(b.notes || ''),
    ...(b.pub_date ? { pub_date: String(b.pub_date) } : {}),
    ...((b.rollback !== undefined || b.sha256 !== undefined) && { sha256: b.sha256, size: b.size }),
    ...(b.rollback !== undefined && { rollback: b.rollback }),
  };
  validateRollbackOffer(update, { version, stagedVersion, channel });
  return update;
}
/**
 * The feed's update, or null when up to date. A version a Windows or Linux helper rolled back (`skip`) counts as up to
 * date for a scheduled check, so it is not staged and restarted into again; an explicit rollback offer never is.
 * @param {{ url: string, channel: string, version: string, stagedVersion: string | undefined, platform: string, arch: string, installId: string,
 *   headers: Record<string, string>, fetch: (url: string, init: object) => Promise<any>, skip?: string | null }} o
 */
async function readUpdateFeed(o) {
  const update = await readFeedReply(o);
  return update && o.skip && update.name === o.skip && !update.rollback ? null : update;
}

/**
 * The sign-in header a restricted channel's feed needs: the server shows beta and dogfood only to staff accounts.
 * @param {(() => Promise<string | null>) | undefined} readToken
 * @param {string} channel
 * @returns {Promise<Record<string, string>>}
 */
async function feedAuth(readToken, channel) {
  if (channel === 'stable') return {};
  // signed out (null) asks without the header; a token that can't be read fails the check, which shows the reason
  const token = await readToken?.().catch((error) => {
    throw new Error(`Could not check the ${channel} channel: your MoPilot sign-in could not be read (${messageOf(error)})`);
  });
  return token ? { authorization: `Bearer ${token}` } : {};
}

module.exports = { feedAuth, readUpdateFeed };
