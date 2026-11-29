// Connecting an Azure DevOps organization with the user's own personal access token: what Settings asks for, and the check with that organization before the token is kept.
const { request } = require('../rest.cjs');
const { accountKeyOf, basic, ORG } = require('./api.cjs');

/** The token's account in organization `host` (its name), or why the token is not kept. */
async function verify(/** @type {{ host: string | null, token: string }} */ { host: org, token }) {
  try {
    const me = await request(`https://dev.azure.com/${org}/_apis/connectionData?api-version=7.1-preview.1`, {
      headers: { Authorization: basic(token) },
    });
    const user = me?.authenticatedUser;
    // a token Azure DevOps does not accept is answered with an anonymous user, not an error
    if (!user || typeof user.id !== 'string' || /^0{8}-/.test(user.id))
      return {
        ok: /** @type {const} */ (false),
        error: `Azure DevOps didn’t accept that token for ${org}. Check it, and that it can read this organization.`,
      };
    const name = user.providerDisplayName;
    return { ok: /** @type {const} */ (true), name: typeof name === 'string' && name ? name : null };
  } catch (e) {
    // request throws only HostError
    const error = /** @type {InstanceType<typeof import('../rest.cjs').HostError>} */ (e);
    if (error.status === 401 || error.status === 403 || error.status === 203)
      return {
        ok: /** @type {const} */ (false),
        error: `Azure DevOps didn’t accept that token for ${org}. Check it, and that it can read this organization.`,
      };
    if (error.status === 404) return { ok: /** @type {const} */ (false), error: `Azure DevOps has no organization ${org}.` };
    return { ok: /** @type {const} */ (false), error: 'Azure DevOps didn’t answer. Check the connection, then try again.' };
  }
}

/** What Settings → Connectors asks for to connect an Azure DevOps organization, and how it is checked (see codeHost/connections.cjs). */
const connection = {
  host: { label: 'Azure DevOps organization', placeholder: 'contoso' },
  user: null,
  token: { label: 'Personal access token' },
  help: 'Connect each organization you clone from (dev.azure.com/<organization>). Create a personal access token in Azure DevOps (User settings → Personal access tokens) with Code (Read & write) and Work Items (Read).',
  /** The account key: the organization, as dev.azure.com names it. */
  key: (/** @type {string | null} */ org) => (org && ORG.test(org) ? accountKeyOf(org) : null),
  verify,
};

module.exports = { connection };
