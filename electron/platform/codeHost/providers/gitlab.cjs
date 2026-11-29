// The GitLab code-host provider: every merge request and issue operation through GitLab CLI (glab), for gitlab.com and self-managed gitlab.<domain> hosts.
const { isGitlabHost } = require('../../../../shared/pullRequest.mjs');
const { draftPullRequest } = require('../../prCreate.cjs');
const { readPullRequest, readStackParents } = require('../gitlab/read.cjs');
const { createPullRequest, mergePullRequest } = require('../gitlab/write.cjs');
const { createStacker } = require('../gitlab/stack.cjs');
const { findStartSource, fetchPullRequest, fetchIssue } = require('../gitlab/source.cjs');

module.exports = {
  id: 'gitlab',
  name: 'GitLab',
  matchHost: isGitlabHost,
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
