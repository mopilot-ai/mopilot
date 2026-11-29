// Connecting Bitbucket Cloud with the user's own token: what Settings asks for, and the check with Bitbucket before the token is kept.
const { request } = require('../rest.cjs');
const { API, HOST, basic } = require('./api.cjs');

/** The token's account, as Bitbucket answers `/user`: its name, or why the token is not kept. */
async function verify(/** @type {{ user: string | null, token: string }} */ { user, token }) {
  const Authorization = basic(/** @type {string} */ (user), token);
  try {
    const me = await request(`${API}/user`, { headers: { Authorization } });
    const name = me?.display_name ?? me?.nickname;
    return { ok: /** @type {const} */ (true), name: typeof name === 'string' ? name : null };
  } catch (e) {
    // request throws only HostError
    const error = /** @type {InstanceType<typeof import('../rest.cjs').HostError>} */ (e);
    if (error.status === 401 || error.status === 403)
      return {
        ok: /** @type {const} */ (false),
        error: 'Bitbucket refused that email and API token. Check both, and that the token can read your account.',
      };
    return { ok: /** @type {const} */ (false), error: 'Bitbucket didn’t answer. Check the connection, then try again.' };
  }
}

/** What Settings → Connectors asks for to connect Bitbucket, and how it is checked (see codeHost/connections.cjs). */
const connection = {
  host: null,
  user: { label: 'Atlassian account email' },
  token: { label: 'Bitbucket API token' },
  help: 'Create an API token with scopes in your Atlassian account settings (Security → API tokens), with read and write access to repositories and pull requests and read access to your account and workspace membership.',
  /** The account key a token is kept under: Bitbucket Cloud has one host. */
  key: () => HOST,
  verify,
};

module.exports = { connection };
