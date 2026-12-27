// The wire method that reads a chat's folder's commits and branches, and one commit's or branch comparison's patch (shared/gitHistory.mjs): an older Host has none, so the app offers neither there.
import { validRef, validSha } from '../../gitHistory.mjs';

export const GIT_HISTORY_FEATURE = 'gitHistory';
const MAX_SKIP = 1_000_000;
const MAX_QUERY = 200;

/** @param {{ bad: (message: string) => Error, pathOf: (v: unknown, what: string) => string }} kit */
export default ({ bad, pathOf }) => ({
  features: [GIT_HISTORY_FEATURE],
  methods: {
    'host.gitHistory': {
      access: /** @type {const} */ ('paired'),
      requires: [GIT_HISTORY_FEATURE],
      parse: (/** @type {any} */ p) => {
        const path = pathOf(p.path, 'a folder');
        if (p.op === 'refs') return { path, op: p.op };
        if (p.op === 'commit') {
          if (!validSha(p.sha)) throw bad('That is not a commit.');
          return { path, op: p.op, sha: p.sha };
        }
        if (p.op === 'compare') {
          if (!validRef(p.ref)) throw bad('That is not a branch.');
          return { path, op: p.op, ref: p.ref };
        }
        if (p.op !== 'commits') throw bad('Pick commits or branches.');
        const skip = p.skip ?? 0;
        const query = p.query ?? '';
        if (!Number.isSafeInteger(skip) || skip < 0 || skip > MAX_SKIP) throw bad('That is not a place in the history.');
        if (typeof query !== 'string' || query.length > MAX_QUERY || query.includes('\0')) throw bad('Type a shorter search.');
        return { path, op: p.op, skip, query };
      },
    },
  },
});
