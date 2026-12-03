// Requests from GitHub, read with the owner's own gh sign-in: the owner's notifications since the last look, then the new comments (and a newly opened issue or pull request's own text) in each thread they name. A reply is a comment in that thread from the owner's account, marked as the bot's. No hosted service: a request is seen at the next look, about two minutes later.

const API = 'https://api.github.com/';
/** A first look reaches back this far, so a new setup does not answer last month's threads. */
const FIRST_LOOK_MS = 60 * 60_000;

const { githubEventOf } = require('../../../shared/molly/events.mjs');

const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const pathOf = (url) => (typeof url === 'string' && url.startsWith(API) ? url.slice(API.length) : null);
const threadUrlOf = (html) => String(html ?? '').replace(/#.*$/, '');

/**
 * @param {{ run: (cmd: string, args: string[], o: object) => Promise<{ ok: boolean, stdout: string, stderr: string }>, cwd: string, now: () => number }} o
 */
function createGithubAsks({ run, cwd, now }) {
  async function gh(args) {
    const r = await run('gh', args, { cwd, timeout: 30_000 });
    if (!r.ok) throw new Error(r.stderr.trim() || 'GitHub CLI failed. Check that gh is installed and signed in.');
    return JSON.parse(r.stdout || 'null');
  }
  /** @type {string | null} */
  let login = null;

  return {
    name: 'github',
    /** The owner's GitHub login, read once. */
    async owner() {
      if (!login) {
        const me = await gh(['api', 'user']);
        if (!record(me) || typeof me.login !== 'string') throw new Error('GitHub did not say who is signed in.');
        login = me.login;
      }
      return /** @type {string} */ (login);
    },
    /**
     * The messages since `cursor`, oldest first, and the cursor for the next look.
     * @param {{ since?: string } | null} cursor
     */
    async read(cursor) {
      const since = typeof cursor?.since === 'string' ? cursor.since : iso(now() - FIRST_LOOK_MS);
      const me = String(await this.owner());
      const notes = await gh(['api', '-X', 'GET', 'notifications', '-f', 'all=true', '-f', `since=${since}`]);
      const events = [];
      /** what each notification means as an event (a review asked, a merge, a failed run), for a bot's event automations */
      const notices = [];
      let newest = Date.parse(since);
      for (const note of Array.isArray(notes) ? notes : []) {
        if (!record(note)) continue;
        // every notification seen moves the cursor, a kind bots do not read too
        if (Date.parse(note.updated_at) > newest) newest = Date.parse(note.updated_at);
        if (!record(note.subject)) continue;
        const repoUrl = record(note.repository) && typeof note.repository.html_url === 'string' ? note.repository.html_url : null;
        if (note.subject.type === 'CheckSuite') {
          const event = githubEventOf({
            reason: String(note.reason ?? ''),
            type: 'CheckSuite',
            title: String(note.subject.title ?? ''),
            merged: false,
            opened: false,
          });
          if (event)
            notices.push({
              id: `${note.id}:${note.updated_at}`,
              source: 'github',
              event,
              title: String(note.subject.title ?? ''),
              url: repoUrl ? `${repoUrl}/actions` : null,
            });
          continue;
        }
        if (!['Issue', 'PullRequest'].includes(note.subject.type)) continue;
        const issuePath = pathOf(note.subject.url)?.replace(/\/pulls\/(\d+)$/, '/issues/$1');
        if (!issuePath) continue;
        const issue = await gh(['api', issuePath]);
        const opened = record(issue) && Date.parse(issue.created_at) >= Date.parse(since);
        const merged = record(issue) && record(issue.pull_request) && Date.parse(issue.pull_request.merged_at) >= Date.parse(since);
        const event = githubEventOf({
          reason: String(note.reason ?? ''),
          type: note.subject.type,
          title: String(note.subject.title ?? ''),
          merged,
          opened,
        });
        if (event)
          notices.push({
            id: `${note.id}:${note.updated_at}`,
            source: 'github',
            event,
            title: String(note.subject.title ?? ''),
            url: record(issue) ? threadUrlOf(issue.html_url) || null : null,
          });
        if (record(issue) && Date.parse(issue.created_at) >= Date.parse(since) && record(issue.user)) {
          events.push({
            externalId: String(issue.node_id),
            threadKey: threadUrlOf(issue.html_url),
            threadUrl: threadUrlOf(issue.html_url),
            actor: issue.user.login,
            isBot: issue.user.type === 'Bot' || /\[bot\]$/i.test(issue.user.login),
            isOwner: issue.user.login.toLowerCase() === me.toLowerCase(),
            text: `${issue.title ?? ''}\n${issue.body ?? ''}`,
            at: Date.parse(issue.created_at),
            replyTo: { comments: `${issuePath}/comments` },
          });
        }
        const comments = await gh(['api', '-X', 'GET', `${issuePath}/comments`, '-f', `since=${since}`, '-f', 'per_page=100']);
        for (const c of Array.isArray(comments) ? comments : []) {
          if (!record(c) || !record(c.user) || typeof c.body !== 'string') continue;
          events.push({
            externalId: String(c.node_id),
            threadKey: threadUrlOf(c.html_url),
            threadUrl: threadUrlOf(c.html_url),
            actor: c.user.login,
            isBot: c.user.type === 'Bot' || /\[bot\]$/i.test(c.user.login),
            isOwner: c.user.login.toLowerCase() === me.toLowerCase(),
            text: c.body,
            at: Date.parse(c.created_at),
            replyTo: { comments: `${issuePath}/comments` },
          });
        }
      }
      events.sort((a, b) => a.at - b.at);
      // the next look starts a second behind the newest change, so one stamped in the same second is not missed (repeats are dropped)
      return { events, notices, cursor: { since: iso(Math.max(Date.parse(since), newest - 1000)) } };
    },
    /** Posts the bot's reply as a comment in the request's thread. */
    async reply(ask, text) {
      const target = ask.replyTo?.comments;
      if (typeof target !== 'string' || !/^repos\/[^/]+\/[^/]+\/issues\/\d+\/comments$/.test(target))
        throw new Error('This request has no thread to answer in.');
      const posted = await gh(['api', '-X', 'POST', target, '-f', `body=${text}`]);
      return { url: record(posted) && typeof posted.html_url === 'string' ? posted.html_url : null };
    },
  };
}

module.exports = { createGithubAsks, FIRST_LOOK_MS };
