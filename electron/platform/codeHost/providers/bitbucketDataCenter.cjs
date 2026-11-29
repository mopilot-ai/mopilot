// Bitbucket Data Center and Server (self-hosted bitbucket.<domain>) as a code host MoPilot recognizes but does not support yet: detection only, so its remotes get a named unsupported state.
module.exports = {
  id: 'bitbucketDataCenter',
  name: 'Bitbucket Data Center',
  matchHost: (/** @type {string} */ host) => host.startsWith('bitbucket.') && host !== 'bitbucket.org',
};
