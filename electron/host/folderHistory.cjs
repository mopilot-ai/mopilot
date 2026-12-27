// The folders service's history read (folders.cjs): a machine's commits and branches and one commit's or comparison's patch (the Host's `host.gitHistory`), each answer checked before the pane draws it.

/** The most a patch may hold, as the Host bounds it. */
const MAX_PATCH = 4_100_000;

const word = (/** @type {unknown} */ v, /** @type {number} */ max) => typeof v === 'string' && v.length <= max;

/** @param {any} c */
const commit = (c) => word(c?.sha, 64) && word(c.short, 64) && word(c.subject, 100_000) && Number.isFinite(c.at);
/** @param {any} r */
const branch = (r) => word(r?.ref, 1024) && word(r.name, 1024) && typeof r.remote === 'boolean';
/** @param {any} i */
const info = (i) => commit(i) && word(i.body, 20_000) && word(i.author, 10_000);

/** The Host's answer to `op`, or null when it sent something else. @param {string} op @param {any} v */
function readHistory(op, v) {
  if (v?.isRepo === false) return { isRepo: false };
  if (v?.isRepo !== true) return null;
  if (op === 'commits') return Array.isArray(v.commits) && v.commits.every(commit) ? v : null;
  if (op === 'refs') return Array.isArray(v.refs) && v.refs.every(branch) ? v : null;
  if (v.gone === true || v.missing === true) return v;
  if (!word(v.patch, MAX_PATCH) || (v.info !== undefined && !info(v.info))) return null;
  return v;
}

/**
 * @param {object} o
 * @param {(hostId: string, work: (s: any) => Promise<any>) => Promise<any>} o.withSession
 * @param {(s: any, method: string, params: object, what: string) => Promise<any>} o.callRead
 * @param {(method: string, q: any) => any} o.parseParams
 * @param {(what: string) => Error} o.unreadable
 */
function historyCalls({ withSession, callRead, parseParams, unreadable }) {
  return {
    /** @param {string} hostId @param {{ path: string, op: string }} q */
    async history(hostId, q) {
      const params = parseParams('host.gitHistory', q);
      return withSession(hostId, async (s) => {
        const out = readHistory(params.op, await callRead(s, 'host.gitHistory', params, 'see its commits and branches'));
        if (!out) throw unreadable('a history');
        return out;
      });
    },
  };
}

module.exports = { historyCalls };
