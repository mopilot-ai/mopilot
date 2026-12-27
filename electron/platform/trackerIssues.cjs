// The Issues page's reads from the trackers MoPilot connects to with the user's own key: Linear's and Jira's open issues (assigned to the user, or opened by them) and one issue with its text, in the page's shape. Read only.
const { shown } = require('../../shared/quotedTask.mjs');
const { prefixUnits } = require('../../shared/textPrefix.mjs');
const { linearRef } = require('../../shared/startRef.mjs');
const { jiraKey } = require('./jiraSource.cjs');
const { COMMENT_LIMIT, lastComments, NO_COMMENTS } = require('./issueComments.cjs');

const LIMIT = 50;
const MAX_TITLE = 256;
const refuse = (reason, error) => ({
  ok: /** @type {const} */ (false),
  reason,
  error,
});
const incomplete = (who) => refuse('failed', `${who} returned incomplete issue data. Try again.`);
const str = (v) => (typeof v === 'string' && v ? v : null);
/** A title as the tracker shows it, on one line, cut whole. */
const title = (v) => prefixUnits(shown(v).replace(/\s+/g, ' ').trim(), MAX_TITLE);

const HEX = /^#?([0-9a-f]{6})$/i;
const color = (v) => HEX.exec(v ?? '')?.[1].toLowerCase() ?? null;
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(v ?? '') ? v.slice(0, 10) : null);

/** The newest comments of a read, as the page shows them; a read without the list says so instead. */
function commentsOf(found, one) {
  if (!Array.isArray(found)) return { comments: [], moreComments: false, commentsNote: NO_COMMENTS };
  return {
    ...lastComments(found.flatMap((c, n) => (c ? [one(c, n)] : []))),
    commentsNote: null,
  };
}

/** A tracker's refusal with the page's reason: its own `reason` when it gave one. */
const failed = (r) => refuse(r.reason === 'sign-in' ? 'signed_out' : r.reason === 'rate-limited' ? 'rate_limited' : 'failed', r.error);

// both lists name their page size: Linear takes 50 for one that does not, for each of the 50 issues, and refuses a query over 10,000 points (tests/linearQueryCost.invariant.test.ts)
const LINEAR_ROW =
  'identifier title url updatedAt dueDate state { name } labels(first: 20) { nodes { name color } } team { name } inverseRelations(first: 20) { nodes { type issue { state { type } } } }';
const LINEAR_DONE = new Set(['completed', 'canceled']);
const LINEAR_SCOPES = { assigned: 'assignedIssues', created: 'createdIssues' };

function linearRow(i) {
  if (!str(i?.identifier) || !str(i.title) || !/^https:\/\/linear\.app\//.test(i.url ?? '')) return null;
  return {
    url: i.url,
    ref: i.identifier,
    repo: null,
    title: title(i.title),
    state: str(i.state?.name) ?? '',
    labels: (i.labels?.nodes ?? []).flatMap((l) => (str(l?.name) ? [{ name: l.name, color: color(l.color) }] : [])),
    updatedAt: str(i.updatedAt),
    dueDate: day(i.dueDate),
    // an issue that blocks this one and is not done
    blocked: (i.inverseRelations?.nodes ?? []).some((r) => r?.type === 'blocks' && !LINEAR_DONE.has(r.issue?.state?.type)),
    group: str(i.team?.name),
    closeReason: null,
    subIssues: null,
  };
}

async function linearIssues(linear, scope) {
  const field = LINEAR_SCOPES[scope];
  if (!field) return refuse('failed', 'Choose which issues to list.');
  const r = await linear.query(
    `query { viewer { ${field}(first: ${LIMIT}, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { ${LINEAR_ROW} } } } }`,
  );
  if (!r.ok) return failed(r);
  const nodes = r.data.viewer?.[field]?.nodes;
  if (!Array.isArray(nodes)) return incomplete('Linear');
  return {
    ok: true,
    issues: nodes.map(linearRow).filter(Boolean),
    more: nodes.length >= LIMIT,
  };
}

async function linearIssue(linear, url) {
  const ref = linearRef(url);
  if (!ref) return refuse('not_found', 'Enter a Linear issue link.');
  const r = await linear.query(
    `query($id: String!) { issue(id: $id) { ${LINEAR_ROW} description creator { name } comments(first: ${COMMENT_LIMIT + 1}, orderBy: createdAt) { nodes { id body createdAt url user { name } } } } }`,
    { id: ref.key },
  );
  if (!r.ok) return failed(r);
  const row = linearRow(r.data.issue);
  if (!row) return refuse('not_found', `Linear has no issue ${ref.key} you can see.`);
  const i = r.data.issue;
  const comments = commentsOf(i.comments?.nodes, (c, n) => ({
    id: str(c.id) ?? `comment-${n}`,
    author: str(c.user?.name) ?? 'Someone',
    body: str(c.body) ?? '',
    at: str(c.createdAt),
    url: /^https:\/\/linear\.app\//.test(c.url ?? '') ? c.url : null,
  }));
  return {
    ok: true,
    issue: {
      ...row,
      author: str(i.creator?.name),
      body: str(i.description) ?? '',
      ...comments,
    },
  };
}

const JIRA_FIELDS = 'summary,status,updated,labels,duedate,project,issuelinks,resolution';
const JIRA_SCOPES = { assigned: 'assignee', created: 'reporter' };

function jiraRow(i, site) {
  const f = i?.fields;
  if (!str(i?.key) || !str(f?.summary)) return null;
  return {
    url: `${site}/browse/${i.key}`,
    ref: i.key,
    repo: null,
    title: title(f.summary),
    state: str(f.status?.name) ?? '',
    labels: Array.isArray(f.labels) ? f.labels.filter(str).map((name) => ({ name, color: null })) : [],
    updatedAt: str(f.updated),
    dueDate: day(f.duedate),
    // "is blocked by" a linked issue whose status is not Done
    blocked: (Array.isArray(f.issuelinks) ? f.issuelinks : []).some(
      (l) => l?.type?.inward === 'is blocked by' && l.inwardIssue && l.inwardIssue.fields?.status?.statusCategory?.key !== 'done',
    ),
    group: str(f.project?.key) ?? i.key.split('-')[0],
    closeReason: f.status?.statusCategory?.key === 'done' ? str(f.resolution?.name) : null,
    subIssues: null,
  };
}

async function jiraIssues(jira, scope) {
  const who = JIRA_SCOPES[scope];
  if (!who) return refuse('failed', 'Choose which issues to list.');
  const jql = encodeURIComponent(`${who} = currentUser() AND statusCategory != Done ORDER BY updated DESC`);
  // Jira Cloud serves searches on /search/jql; Server and Data Center on /search
  const r = await jira.read(
    (site) =>
      `${new URL(site).hostname.endsWith('.atlassian.net') ? 'search/jql' : 'search'}?jql=${jql}&fields=${JIRA_FIELDS}&maxResults=${LIMIT}`,
  );
  if (!r.ok) return failed(r);
  const found = r.data?.issues;
  if (!Array.isArray(found)) return incomplete('Jira');
  return {
    ok: true,
    issues: found.map((i) => jiraRow(i, r.site)).filter(Boolean),
    more: found.length >= LIMIT,
  };
}

async function jiraIssue(jira, url) {
  const { site } = jira.status();
  const key = site ? jiraKey(url, site) : null;
  if (!key) return refuse('not_found', 'Enter a Jira issue link on the connected site.');
  const r = await jira.read(() => `issue/${key}?fields=${JIRA_FIELDS},description,reporter,comment`);
  if (!r.ok) return failed(r);
  const row = jiraRow(r.data, r.site);
  if (!row) return incomplete('Jira');
  const f = r.data.fields;
  const comments = commentsOf(f.comment?.comments, (c, n) => ({
    id: str(c.id) ?? `comment-${n}`,
    author: str(c.author?.displayName) ?? 'Someone',
    // a body that is not text (a rich document) is not shown, as the description is not
    body: str(c.body) ?? '',
    at: str(c.created),
    url: null,
  }));
  return {
    ok: true,
    issue: {
      ...row,
      author: str(f.reporter?.displayName),
      body: str(f.description) ?? '',
      ...comments,
    },
  };
}

const TRACKERS = {
  linear: { name: 'Linear', list: linearIssues, read: linearIssue },
  jira: { name: 'Jira', list: jiraIssues, read: jiraIssue },
};

/**
 * `source`'s `op` (list or read) through its connection, or why not: not ready, or not connected yet.
 * @param {'linear' | 'jira'} source @param {'list' | 'read'} op @param {any} connection @param {unknown} arg
 */
function trackerRead(source, op, connection, arg) {
  const tracker = TRACKERS[source];
  if (!connection) return refuse('failed', `${tracker.name} isn’t ready yet. Try again in a moment.`);
  if (!connection.status().connected) return refuse('not_connected', `Connect ${tracker.name} to see your issues.`);
  return tracker[op](connection, arg);
}

module.exports = { trackerRead, LIMIT };
