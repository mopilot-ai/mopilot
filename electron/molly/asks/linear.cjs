// Requests from Linear, read with the owner's own Linear key (Settings → Connectors): the comments changed since the last look, across the workspace. A reply is a comment on that issue from the owner's account, marked as the bot's.

const FIRST_LOOK_MS = 60 * 60_000;
const ASSIGNED = `query($since: DateTimeOrDuration!) { issues(first: 50, orderBy: updatedAt, filter: { assignee: { isMe: { eq: true } }, updatedAt: { gt: $since } }) { nodes { id identifier title url } } }`;
const QUERY = `query($since: DateTimeOrDuration!) { comments(first: 50, orderBy: updatedAt, filter: { updatedAt: { gt: $since } }) { nodes { id body createdAt updatedAt user { id name displayName email isMe } issue { id identifier url } } } }`;

const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** @param {{ linear: () => any, now: () => number }} o the connector (null when Linear is not connected) */
function createLinearAsks({ linear, now }) {
  return {
    name: 'linear',
    async read(cursor) {
      const conn = linear();
      if (!conn) throw new Error('Linear is not connected.');
      const since = typeof cursor?.since === 'string' ? cursor.since : new Date(now() - FIRST_LOOK_MS).toISOString();
      const r = await conn.query(QUERY, { since });
      if (!r.ok) throw new Error(r.error || 'Linear did not answer.');
      const nodes = r.data?.comments?.nodes;
      if (!Array.isArray(nodes)) throw new Error('Linear answered without its comments.');
      let newest = since;
      const events = [];
      for (const c of nodes) {
        if (!record(c) || !record(c.user) || !record(c.issue) || typeof c.body !== 'string') continue;
        if (c.updatedAt > newest) newest = c.updatedAt;
        // an edit is a change too; only a new comment is a request
        if (c.createdAt <= since) continue;
        events.push({
          externalId: String(c.id),
          threadKey: String(c.issue.id),
          threadUrl: typeof c.issue.url === 'string' ? c.issue.url : null,
          actor: String(c.user.email || c.user.name || c.user.id),
          actorName: c.user.displayName || c.user.name || null,
          isBot: false,
          isOwner: c.user.isMe === true,
          text: c.body,
          at: Date.parse(c.createdAt),
          replyTo: { issue: { id: c.issue.id, key: c.issue.identifier, url: c.issue.url } },
        });
      }
      events.sort((a, b) => a.at - b.at);
      // the issues assigned to the owner that changed: each is one "assigned" event, taken once (the intake keeps what it saw)
      const assigned = await conn.query(ASSIGNED, { since });
      const notices = (assigned.ok && Array.isArray(assigned.data?.issues?.nodes) ? assigned.data.issues.nodes : [])
        .filter((i) => record(i) && typeof i.id === 'string')
        .map((i) => ({
          id: `assigned:${i.id}`,
          source: 'linear',
          event: 'assigned',
          title: `${i.identifier ?? ''} ${i.title ?? ''}`.trim(),
          url: typeof i.url === 'string' ? i.url : null,
        }));
      return { events, notices, cursor: { since: newest } };
    },
    async reply(ask, text) {
      const conn = linear();
      if (!conn) throw new Error('Linear is not connected.');
      const issue = ask.replyTo?.issue;
      if (!record(issue) || typeof issue.id !== 'string') throw new Error('This request has no issue to answer on.');
      const r = await conn.comment(issue, text);
      if (!r?.ok) throw new Error(r?.error || 'Linear did not take the comment.');
      return { url: r.url ?? null };
    },
  };
}

module.exports = { createLinearAsks, FIRST_LOOK_MS };
