// Connecting a Gitea or Forgejo host (Codeberg included) with the user's own access token: what Settings asks for, and the check with that host before the token is kept.
const { isGiteaHost } = require('../../../../shared/pullRequest.mjs');
const { request } = require('../rest.cjs');

/** The token's account, as the host answers `/user`: its name, or why the token is not kept. */
async function verify(/** @type {{ host: string | null, token: string }} */ { host, token }) {
  try {
    const me = await request(`https://${host}/api/v1/user`, { headers: { Authorization: `token ${token}` } });
    const name = me?.full_name || me?.login;
    return { ok: /** @type {const} */ (true), name: typeof name === 'string' && name ? name : null };
  } catch (e) {
    // request throws only HostError
    const error = /** @type {InstanceType<typeof import('../rest.cjs').HostError>} */ (e);
    if (error.status === 401 || error.status === 403)
      return { ok: /** @type {const} */ (false), error: `${host} refused that access token. Check it, and that it can read your account.` };
    return { ok: /** @type {const} */ (false), error: `${host} didn’t answer. Check the host and the connection, then try again.` };
  }
}

/** What Settings → Connectors asks for to connect a Gitea or Forgejo host, and how it is checked (see codeHost/connections.cjs). */
const connection = {
  host: { label: 'Gitea or Forgejo host', placeholder: 'codeberg.org' },
  user: null,
  token: { label: 'Access token' },
  help: 'Connect gitea.com, codeberg.org, or your own gitea.<domain> or forgejo.<domain>. Create an access token in that site’s settings (Applications) with read and write access to repositories and issues and read access to your user and organizations.',
  /** The account key: the host itself, when MoPilot reads it as Gitea. */
  key: (/** @type {string | null} */ host) => (host && isGiteaHost(host) ? host : null),
  verify,
};

module.exports = { connection };
