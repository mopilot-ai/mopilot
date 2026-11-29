// The Bitbucket Cloud code-host provider: every pull request and issue operation through Bitbucket's REST API with the user's own token (Settings → Connectors), for bitbucket.org.
const { draftPullRequest } = require('../../prCreate.cjs');
const { readPullRequest, readStackParents } = require('../bitbucket/read.cjs');
const { createPullRequest, mergePullRequest } = require('../bitbucket/write.cjs');
const { createStacker } = require('../bitbucket/stack.cjs');
const { findStartSource, fetchPullRequest, fetchIssue } = require('../bitbucket/source.cjs');
const { connection } = require('../bitbucket/connect.cjs');

module.exports = {
  id: 'bitbucket',
  name: 'Bitbucket',
  matchHost: (/** @type {string} */ host) => host === 'bitbucket.org',
  connection,
  readPullRequest,
  readStackParents,
  // the form's starting values come from git alone, as for any host
  draftPullRequest,
  createPullRequest,
  mergePullRequest,
  createStacker,
  findStartSource,
  fetchPullRequest,
  fetchIssue,
};
