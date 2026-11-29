// The Azure DevOps code-host provider: every pull request and work item operation through Azure DevOps's REST API with the user's own personal access token per organization (Settings → Connectors).
const { draftPullRequest } = require('../../prCreate.cjs');
const { readPullRequest, readStackParents } = require('../azureDevOps/read.cjs');
const { createPullRequest, mergePullRequest } = require('../azureDevOps/write.cjs');
const { createStacker } = require('../azureDevOps/stack.cjs');
const { findStartSource, fetchPullRequest, fetchIssue } = require('../azureDevOps/source.cjs');
const { connection } = require('../azureDevOps/connect.cjs');

module.exports = {
  id: 'azureDevOps',
  name: 'Azure DevOps',
  matchHost: (/** @type {string} */ host) => host === 'dev.azure.com' || host === 'ssh.dev.azure.com' || host.endsWith('.visualstudio.com'),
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
