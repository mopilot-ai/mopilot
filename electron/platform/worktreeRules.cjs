// Which worktrees the cleanup rules (Settings → Git) would remove now, and removing one through the safe removal (worktreeCleanup.cjs) after judging it again. Anything that can't be read for certain stays.
const fs = require('node:fs');
const path = require('node:path');
const { createCleanup } = require('./worktreeCleanup.cjs');
const { mapLimit } = require('./worktreeStorage.cjs');
const { sameAsProject } = require('./worktreeRulesCopies.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { ruleReason } = require('../../shared/worktreeRules.mjs');

const DAY_MS = 86_400_000;
/** How often, and how long apart, the processes are read again while one works in a worktree. */
const LOOKS = 3;
const LOOK_MS = 1000;
/** A worktree this young is still being set up for its chat. */
const YOUNG_MS = 3_600_000;
/** Worktrees judged at a time in a survey. */
const JUDGES = 4;
/** A branch's own work, as its reflog words it; a fast-forward or a reset brings no work of its own. */
const OWN_WORK = /^(commit|cherry-pick|revert|am)\b/;

/**
 * @typedef {{ id: string, folders: string[], held: boolean, deleted: boolean, usedAt: number | null, lost?: boolean }} Chat
 *   `held`: its turn runs or waits, it is pinned, snoozed, open in a window or scheduled; `usedAt` null: unknown;
 *   `lost`: its agent no longer knows its session, so only the ledger can say which worktree it was in
 * @typedef {{ path: string, repo: string, branch: string, rule: import('../../shared/worktreeRules.mjs').WorktreeRule,
 *   reason: string, chats: string[], copies: string[] }} Item `copies`: the ignored files that are the project's own
 * @typedef {{ chats: Chat[], cwds: string[] }} Seen
 */

/** Said to the person: without the processes nothing can be judged. */
const NO_PROCESSES = "Can't see which folders running programs use, so nothing is removed.";

/**
 * @param {object} d
 * @param {Parameters<typeof createCleanup>[0]['list']} d.list every worktree under the root
 * @param {Parameters<typeof createCleanup>[0]['git']} d.git
 * @param {Parameters<typeof createCleanup>[0]['remove']} d.remove
 * @param {Parameters<typeof createCleanup>[0]['adopted']} d.adopted
 * @param {(p: string) => string} d.canonical
 * @param {(repo: string) => Promise<string>} d.defaultBranch
 * @param {(kept: object) => Promise<Chat[]>} d.chats every chat with its folders; rejects, saying why, when that can't be
 *   told. `kept` holds what was read once: the same object for a survey and the removals that follow it.
 * @param {() => Promise<string[] | null>} d.processes the folder each running process works in, null when unreadable
 * @param {(path: string) => string[]} d.knownChats the chats seen in this worktree before, by canonical path (the ledger)
 * @param {(path: string, ids: string[]) => void} d.noteChats
 * @param {(id: string) => boolean} d.isDeleted
 * @param {() => number} d.now
 * @param {() => Promise<unknown>} [d.pause] between two looks at the running processes
 */
function createRules(d) {
  const pause = d.pause ?? (() => new Promise((resolve) => setTimeout(resolve, LOOK_MS)));
  /** What the judging under way goes by. */
  /** @type {Seen} */
  let seen = { chats: [], cwds: [] };
  /** What the chats' reader read once, for a survey and the removals after it. */
  let kept = {};
  /** Worktrees the safe removal refused: each is judged by all it would lose from then on, so none is offered for ever. */
  const refused = new Set();
  /** Real paths, each asked of the disk once a survey. @type {Map<string, string>} */
  let real = new Map();
  const canon = (/** @type {string} */ p) => {
    let at = real.get(p);
    if (at === undefined) real.set(p, (at = d.canonical(p)));
    return at;
  };
  /** The folders the running processes work in; unreadable ones throw: "nothing to remove" would be a wrong answer. */
  const processes = async () => {
    const cwds = await d.processes();
    if (!cwds) throw new Error(NO_PROCESSES);
    return cwds.map(canon);
  };
  const base = {
    list: d.list,
    git: d.git,
    adopted: d.adopted,
    canonical: d.canonical,
    // only a chat that holds its worktree keeps it from the rules; an idle one gets it back with its next message
    chatFolders: async () => seen.chats.filter((c) => c.held && !c.deleted).flatMap((c) => c.folders),
  };
  const cleanup = createCleanup({ ...base, remove: d.remove });

  /** Whether `it` is `at` or under it, both canonical. */
  const within = (/** @type {string} */ at, /** @type {string} */ it) => it === at || it.startsWith(at + path.sep);
  const out = async (/** @type {string} */ cwd, /** @type {string[]} */ ...args) => {
    const r = await d.git(args, cwd);
    return r.ok ? r.stdout.trim() : null;
  };
  const yes = async (/** @type {string} */ cwd, /** @type {string[]} */ ...args) => (await d.git(args, cwd)).ok;

  /** The branches a branch of this repository is merged into: the default one and the one it started from, here or on origin. */
  async function basesOf(/** @type {string} */ repo, /** @type {string} */ dir, /** @type {string} */ branch) {
    const info = JSON.parse(fs.readFileSync(path.join(path.dirname(dir), '.mopilot-worktree.json'), 'utf8'));
    const names = [await d.defaultBranch(repo), info.sourceBranch];
    const bases = [];
    for (const name of new Set(names.filter((n) => typeof n === 'string' && n && n !== 'HEAD'))) {
      const short = name.replace(/^origin\//, '');
      if (short === branch) continue;
      for (const ref of [`refs/heads/${short}`, `refs/remotes/origin/${short}`])
        if (await yes(repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)) bases.push(ref);
    }
    return bases;
  }

  /**
   * `-c` words that put `false` in place of the person's merge drivers, so judging runs none of them: a file that needs
   * one reads as a conflict, and its worktree stays.
   */
  async function noDrivers(/** @type {string} */ dir) {
    // exits 1, saying nothing, when there is none
    const r = await d.git(['config', '-z', '--name-only', '--get-regexp', '^merge\\..*\\.driver$'], dir);
    return r.stdout.split('\0').flatMap((key) => (key ? ['-c', `${key}=false`] : []));
  }

  /** How the branch's work stands, or null when the worktree has to stay. */
  async function standing(/** @type {{ path: string, repo: string }} */ wt) {
    const branch = await out(wt.path, 'symbolic-ref', '--quiet', '--short', 'HEAD');
    const head = await out(wt.path, 'rev-parse', 'HEAD');
    if (!branch || !head) return null;
    const unpushed = await out(wt.path, 'rev-list', '--count', 'HEAD', '--not', '--remotes');
    if (unpushed === null) return null;
    const bases = await basesOf(wt.repo, wt.path, branch);
    let contained = false;
    for (const base of bases) if (!contained) contained = await yes(wt.path, 'merge-base', '--is-ancestor', 'HEAD', base);
    const log = await out(wt.path, 'reflog', 'show', '--no-show-signature', '--format=%gs', `refs/heads/${branch}`);
    const entries = log ? log.split('\n') : [];
    const own = entries.some((e) => OWN_WORK.test(e));
    // a squash or rebase merge: merging the branch into its base would change nothing there
    let squashed = false;
    for (const base of own && !contained ? bases : []) {
      // commits that cancel out (a revert, an empty one) change nothing either, and nothing of them was merged
      if (await yes(wt.path, 'diff', '--quiet', '--no-ext-diff', '--no-textconv', `${base}...HEAD`)) continue;
      const tree = await out(wt.path, ...(await noDrivers(wt.path)), 'merge-tree', '--write-tree', base, 'HEAD');
      if (tree && tree === (await out(wt.path, 'rev-parse', `${base}^{tree}`))) squashed = true;
    }
    if (Number(unpushed) !== 0 && !contained && !squashed) return null;
    const stashes = await out(wt.path, 'stash', 'list', '--format=%gs%x09%P');
    if (stashes === null) return null;
    const mine = stashes.split('\n').some((line) => {
      const [subject, parents = ''] = line.split('\t');
      return subject.startsWith(`WIP on ${branch}:`) || subject.startsWith(`On ${branch}:`) || (own && parents.split(' ')[0] === head);
    });
    if (mine) return null;
    return {
      branch,
      merged: own && (contained || squashed),
      // the oldest entry is the branch's creation: without it the history is not all there to say "no commits"
      empty: !own && contained && !!entries.at(-1)?.startsWith('branch: '),
    };
  }

  /** When the worktree was last used, or null when a chat in it can't say. */
  async function usedAt(/** @type {{ path: string, createdAt: number }} */ wt, /** @type {Chat[]} */ chats) {
    const moved = await out(wt.path, 'log', '-g', '-1', '--no-show-signature', '--format=%ct', 'HEAD');
    if (!moved || chats.some((c) => c.usedAt === null)) return null;
    return Math.max(wt.createdAt, Number(moved) * 1000, ...chats.map((c) => /** @type {number} */ (c.usedAt)));
  }

  const ignoredNames = (/** @type {string[]} */ keys) => keys.map((k) => k.slice('ignored:'.length));

  /**
   * The keys of what `wt` would lose when all of it is ignored files the project has too, so nothing is lost with them;
   * null when anything else would be (uncommitted, submodules, a git operation, unreadable, a file of its own).
   * @param {{ path: string, repo: string }} wt
   * @param {{ losses: { kind: string }[], keys: string[] }} row
   */
  async function copiesOf(wt, row) {
    if (row.losses.some((l) => l.kind !== 'ignored')) return null;
    return (await sameAsProject(wt.repo, wt.path, ignoredNames(row.keys))) ? row.keys : null;
  }

  /**
   * The rule that takes `wt` away now, or null when it stays.
   * @returns {Promise<Item | null>}
   */
  async function judge(
    /** @type {{ path: string, repo: string | null, branch: string | null, createdAt: number }} */ wt,
    /** @type {import('../../shared/worktreeRules.mjs').WorktreeRules} */ rules,
  ) {
    const { chats, cwds } = seen;
    if (!wt.repo || d.now() - wt.createdAt < YOUNG_MS) return null;
    const at = canon(wt.path);
    const known = d.knownChats(at);
    // a chat whose session is gone was in the worktree the ledger saw it in
    const here = chats.filter((c) => c.folders.some((f) => within(at, canon(f))) || (c.lost && known.includes(c.id)));
    const live = here.filter((c) => !c.deleted);
    d.noteChats(
      at,
      here.map((c) => c.id),
    );
    if (live.some((c) => c.held) || cwds.some((c) => within(at, c))) return null;
    const row = await cleanup.readListed(wt, [], refused.has(at));
    if (row.blocker) return null;
    const copies = row.losses.length ? await copiesOf({ path: wt.path, repo: wt.repo }, row) : [];
    if (!copies) return null;
    const work = await standing({ path: wt.path, repo: wt.repo });
    if (!work) return null;
    const ids = d.knownChats(at);
    // the ledger calls one deleted that an agent lists again: it works, here or elsewhere
    const deleted = (/** @type {string} */ id) => d.isDeleted(id) && !chats.some((c) => c.id === id && !c.deleted);
    let rule = /** @type {Item['rule'] | null} */ (null);
    if (rules.deletedChat && !live.length && ids.length && ids.every(deleted)) rule = 'deletedChat';
    else if (rules.merged && work.merged) rule = 'merged';
    else if (rules.empty && work.empty) rule = 'empty';
    else if (rules.unusedDays !== null) {
      const since = d.now() - rules.unusedDays * DAY_MS;
      // a chat whose session is gone, used within the days, could have worked in any of them
      if (!chats.some((c) => c.lost && c.usedAt !== null && c.usedAt > since)) {
        const used = await usedAt(wt, live);
        if (used !== null && used <= since) rule = 'unused';
      }
    }
    if (!rule) return null;
    const reason = ruleReason(rule, rules.unusedDays);
    return { path: wt.path, repo: wt.repo, branch: work.branch, rule, reason, chats: live.map((c) => c.id), copies };
  }

  /**
   * A command that is over in a moment (MoPilot's own `git` or `gh pr view` of a chat's folder) is not someone working
   * there: with a process in one of `worktrees`, look at the processes again. What still runs keeps its worktree.
   */
  async function outwait(/** @type {{ path: string }[]} */ worktrees) {
    for (let look = 0; look < LOOKS && worktrees.some((w) => seen.cwds.some((c) => within(canon(w.path), c))); look++) {
      await pause();
      seen = { chats: seen.chats, cwds: await processes() };
    }
  }

  /** One that can't be judged stays, and the rest are still judged. */
  const judged = (/** @type {Parameters<typeof judge>} */ ...args) =>
    judge(...args).catch((error) => {
      noteIgnored('judge a worktree for the cleanup rules', error);
      return null;
    });

  /** What the rules would remove under `root` now. */
  async function survey(/** @type {string} */ root, /** @type {import('../../shared/worktreeRules.mjs').WorktreeRules} */ rules) {
    kept = {};
    real = new Map();
    seen = { chats: await d.chats(kept), cwds: await processes() };
    const all = await d.list(root);
    await outwait(all);
    const items = await mapLimit(all, JUDGES, (wt) => judged(wt, rules));
    return /** @type {Item[]} */ (items.filter(Boolean));
  }

  /**
   * Judge one again with what can have changed read anew (the processes, which chats are held, new chats and ones that
   * moved to another session), then remove it through the safe removal, which refuses any loss but the copies judged here.
   * `ready` runs between the two, for what has to be saved while the folder is still there.
   * @param {string} root
   * @param {string} p
   * @param {import('../../shared/worktreeRules.mjs').WorktreeRules} rules
   * @param {(item: Item) => Promise<unknown>} ready
   * @returns {Promise<Item | null>} the one removed
   */
  async function remove(root, p, rules, ready) {
    const cwds = await processes();
    const wt = (await d.list(root)).find((w) => canon(w.path) === canon(p));
    if (!wt) return null;
    seen = { chats: seen.chats, cwds };
    await outwait([wt]);
    seen = { chats: await d.chats(kept), cwds: seen.cwds };
    const item = await judged(wt, rules);
    if (!item) return null;
    await ready(item);
    const safe = createCleanup({
      ...base,
      // compared once more right before it goes: a file written to since keeps the worktree
      remove: async (it) => (await sameAsProject(it.repo, it.path, ignoredNames(item.copies))) && d.remove(it),
    });
    if ((await safe.remove(root, item.path, item.copies, [])) === 'removed') return item;
    refused.add(canon(wt.path));
    return null;
  }

  return { survey, remove };
}

module.exports = { createRules, YOUNG_MS, LOOKS, JUDGES };
