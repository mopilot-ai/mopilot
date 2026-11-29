// The Gitea code-host provider (Forgejo and Codeberg too): every pull request and issue operation through the host's REST API with the user's own token for that host (Settings → Connectors).
const { isGiteaHost } = require('../../../../shared/pullRequest.mjs');
const { draftPullRequest } = require('../../prCreate.cjs');
const { readPullRequest, readStackParents } = require('../gitea/read.cjs');
const { createPullRequest, mergePullRequest } = require('../gitea/write.cjs');
const { createStacker } = require('../gitea/stack.cjs');
const { findStartSource, fetchPullRequest, fetchIssue } = require('../gitea/source.cjs');
const { connection } = require('../gitea/connect.cjs');

module.exports = {
  id: 'gitea',
  name: 'Gitea',
  matchHost: isGiteaHost,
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
