// The rows of the Claude Code session list, kept per transcript while its stat is the same: a pass stats every
// transcript and asks the SDK only about the changed ones, and the SDK's full listing decides where only it can.
const path = require('node:path');
const { redactor } = require('../../../shared/secretRedact.cjs');
const { fs } = require('../../platform/ports/fs.cjs');
const { projectsRoot } = require('../../platform/claudeHome.cjs');
const { createStatCache, statSig } = require('../../platform/statCache.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { carriesName } = require('./userTitle.cjs');

const VERSION = 1;
/** More changed transcripts than this and the SDK's full listing is the cheaper way. */
const MOST_ASKED = 100;
/** The end of a transcript the SDK reads its titles and its hand-over from. */
const TAIL = 64 * 1024;
/** How many transcripts are read at once. */
const BATCH = 16;
const TRANSCRIPT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;
/** A project folder's name that '/' and its other letters lead back to: not cut short, not a Windows path's. */
const ASKABLE = /^-[A-Za-z0-9-]{0,199}$/;
const CONTINUED = '"type":"continued-in"';
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What every message of a conversation carries, by which the SDK tells a transcript with content. */
const MESSAGE = '"parentUuid":';
/** The mark the SDK ends a cut title or prompt with, and the spaces it trims there. */
const CUT_END = /[\s\u2026]+$/;

/**
 * @typedef {{ sessionId: string, lastModified: number, fileSize?: number, cwd?: string } & Record<string, unknown>} Row
 * @typedef {{ row: Row | null, after?: [string, number?, number?, string?][], cwd?: string | null }} Kept `after`: the
 *   transcripts this one says it was continued in, as they were; `cwd`: the folder the row lacks, null when it has none
 * @typedef {Kept & { unsure?: boolean }} Answer `unsure`: a read it rests on failed, so it serves this pass only
 * @typedef {{ id: string, folder: string, file: string, title?: string, size: number, mtime: number, ino: number,
 *   sig: string }} File `title`: the file that names it, when there is one
 * @typedef {{ getSessionInfo: (id: string, o?: { dir: string }) => Promise<Row | undefined> }} Sdk
 */

/** The SDK whose rules the kept rows were made by; null (nothing is kept on disk) when it cannot be told. */
function sdkVersion(resolve = require.resolve) {
  try {
    const entry = resolve('@anthropic-ai/claude-agent-sdk');
    return String(JSON.parse(String(fs.readFileSync(path.join(path.dirname(entry), 'package.json'), 'utf8'))).version);
  } catch (error) {
    noteIgnored("read the Claude SDK's version", error);
    return null;
  }
}

/** Whether a row, or the folder found for it, holds a saved secret's value, or the start of one where it was cut. */
const holdsSecret = (/** @type {Kept} */ kept) =>
  [...Object.values(kept.row ?? {}), kept.cwd].some(
    (v) => typeof v === 'string' && (redactor.holds(v) || redactor.endsOpen(v.replace(CUT_END, ''))),
  );

/** @param {() => string} root @param {{ dir?: () => string, version?: () => string | null }} [o] */
function rowCache(root, { dir, version = sdkVersion } = {}) {
  let sdk = /** @type {string | null | undefined} */ (undefined);
  /** @type {WeakMap<Kept, boolean>} what was looked through once, until another secret is saved */
  let clean = new WeakMap();
  const mayStore = (/** @type {Kept} */ v) => {
    let ok = clean.get(v);
    if (ok === undefined) clean.set(v, (ok = !holdsSecret(v)));
    return ok;
  };
  const cache = /** @type {ReturnType<typeof createStatCache<Kept>>} */ (
    createStatCache({
      name: 'claude-session-rows.json',
      version: VERSION,
      key: () => ((sdk ??= version()) === null ? null : `${sdk}\n${root()}`),
      valid: (v) => !!v && (v.row === null || typeof v.row?.sessionId === 'string'),
      mayStore,
      dir,
    })
  );
  redactor.onAdd(() => {
    clean = new WeakMap();
    cache.recheck();
  });
  /** A kept value was written into: it is looked through again. */
  const touched = (/** @type {Kept} */ v) => {
    clean.delete(v);
    cache.changed();
  };
  return Object.assign(cache, { touched });
}

async function batched(/** @type {any[]} */ list, /** @type {(x: any) => Promise<any>} */ run) {
  const out = [];
  for (let i = 0; i < list.length; i += BATCH) out.push(...(await Promise.all(list.slice(i, i + BATCH).map(run))));
  return out;
}

const entriesOf = async (/** @type {string} */ dir) => {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (error) {
    noteIgnored('list the Claude Code transcripts', error, ['ENOENT', 'ENOTDIR']);
    return [];
  }
};
const statOf = async (/** @type {string} */ file) => {
  try {
    return await fs.promises.stat(file);
  } catch (error) {
    noteIgnored('read a transcript', error, ['ENOENT', 'ENOTDIR']);
    return null;
  }
};

/** Every transcript under `root`, by "folder/id", with the stat of it and of the name file beside it. */
async function walk(/** @type {string} */ root) {
  /** @type {Map<string, File>} */
  const files = new Map();
  const folders = (await entriesOf(root)).filter((d) => d.isDirectory());
  await Promise.all(
    folders.map(async (folder) => {
      const dir = path.join(root, folder.name);
      const inside = await entriesOf(dir);
      const beside = new Set(inside.filter((e) => e.isDirectory()).map((e) => e.name));
      await Promise.all(
        inside.map(async (e) => {
          const id = TRANSCRIPT.exec(e.name)?.[1];
          if (!id) return;
          const file = path.join(dir, e.name);
          const named = path.join(dir, id, 'custom-title.json');
          const [s, title] = await Promise.all([statOf(file), beside.has(id) ? statOf(named) : null]);
          if (!s) return;
          const sig = `${statSig(s)}:${title ? statSig(title) : ''}`;
          files.set(`${folder.name}/${id}`, {
            id,
            folder: folder.name,
            file,
            ...(title ? { title: named } : {}),
            size: s.size,
            mtime: s.mtime.getTime(),
            ino: s.ino,
            sig,
          });
        }),
      );
    }),
  );
  return files;
}

/** The first or the last TAIL bytes of a transcript, as the SDK reads them; null when they cannot be read. */
async function endOf(/** @type {File} */ f, /** @type {'head' | 'tail'} */ which) {
  try {
    const handle = await fs.promises.open(f.file, 'r');
    try {
      const bytes = Buffer.alloc(Math.min(TAIL, f.size));
      await handle.read(bytes, 0, bytes.length, which === 'head' ? 0 : f.size - bytes.length);
      return bytes;
    } finally {
      await handle.close();
    }
  } catch (error) {
    noteIgnored('read the end of a transcript', error, ['ENOENT']);
    return null;
  }
}

/**
 * Whether a line is a message the SDK surely counts as the conversation going on after a hand-over, which it then
 * passes over. Narrower than the SDK's own rule: a line in doubt leaves the hand-over to the listing.
 */
function goesOn(/** @type {any} */ o) {
  if (o?.type === 'assistant') return o.isApiErrorMessage !== true && typeof o.message?.stop_reason === 'string';
  if (o?.type !== 'user' || o.isMeta === true || o.isCompactSummary === true) return false;
  const content = o.message?.content;
  const blocks = Array.isArray(content) ? content : [{ type: 'text', text: content }];
  if (blocks.some((b) => b?.type === 'tool_result')) return false;
  return blocks.some((b) => b?.type === 'text' && typeof b.text === 'string' && !b.text.includes('<') && /^\s*[^\s[]/.test(b.text));
}

/** The session the end of a transcript says it was handed to: its last such line, unless the conversation went on. */
function handedTo(/** @type {string} */ text) {
  for (const line of text.split('\n').reverse()) {
    const marked = line.includes(CONTINUED);
    if (!marked && !line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch (error) {
      // a line being written, or the one the tail begins in
      noteIgnored('read a line of a transcript', error);
      continue;
    }
    if (marked && o?.type === 'continued-in' && typeof o.continuedInSessionId === 'string')
      return SESSION_ID.test(o.continuedInSessionId) ? o.continuedInSessionId : undefined;
    if (goesOn(o)) return undefined;
  }
  return undefined;
}

/**
 * The transcript `f` says it was continued in, as it is now; undefined when it says nothing of the kind, null when `f`
 * cannot be read.
 */
async function continuedIn(/** @type {File} */ f, /** @type {Map<string, File>} */ files) {
  const tail = await endOf(f, 'tail');
  if (!tail) return null;
  const id = tail.includes(CONTINUED) ? handedTo(tail.toString('utf8')) : undefined;
  if (!id) return undefined;
  const t = files.get(`${f.folder}/${id}`);
  return [/** @type {[string, number?, number?, string?]} */ (t ? [id, t.size, t.ino, t.sig] : [id])];
}

/** Whether a transcript `f` was continued in has a conversation, so that the listing leaves `f` out. */
async function handedOver(/** @type {File} */ f, /** @type {NonNullable<Kept['after']>} */ after, /** @type {Map<string, File>} */ files) {
  for (const [id] of after) {
    const t = files.get(`${f.folder}/${id}`);
    if (!t) continue;
    for (const which of /** @type {const} */ (['head', 'tail'])) if ((await endOf(t, which))?.includes(MESSAGE)) return true;
  }
  return false;
}

/**
 * Whether what was kept of `f` still holds. A transcript handed over to another one is left out once that one has
 * content, which it keeps while it grows; until then any change of it may decide.
 */
function holds(/** @type {{ sig: string, value: Kept } | undefined} */ e, /** @type {File} */ f, /** @type {Map<string, File>} */ files) {
  if (e?.sig !== f.sig) return false;
  return (e.value.after ?? []).every(([id, size, ino, sig]) => {
    const t = files.get(`${f.folder}/${id}`);
    if (size === undefined) return !t;
    return e.value.row ? t?.sig === sig : !!t && t.ino === ino && t.size >= size;
  });
}

/** The folder to ask the SDK about `folder` with, or null when its name does not lead back to it. */
async function dirOf(/** @type {string} */ folder) {
  if (!ASKABLE.test(folder)) return null;
  const dir = `/${folder.slice(1)}`;
  try {
    return (await fs.promises.realpath(dir)) === dir ? dir : null;
  } catch (error) {
    noteIgnored("look for a project's folder", error, ['ENOENT', 'ENOTDIR']);
    return dir;
  }
}

/**
 * The row of one changed transcript, as the listing would give it; null when only the listing's own rule can say. A
 * read that fails answers as a transcript the listing leaves out does, so that answer is kept only when a second ask
 * agrees and the transcript can be read.
 * @param {Sdk} sdk @param {File} f @param {Map<string, File>} files @param {boolean} listed whether it had a row
 * @returns {Promise<Answer | null>}
 */
async function ask(sdk, f, files, listed) {
  if (!f.size) return { row: null };
  const dir = await dirOf(f.folder);
  if (dir === null) return null;
  const after = await continuedIn(f, files);
  if (after) return null;
  let answer = await sdk.getSessionInfo(f.id, { dir });
  // a row that goes, and an answer about another file, are the listing's to judge
  if (!answer && listed) return null;
  answer ||= await sdk.getSessionInfo(f.id, { dir });
  const unsure = after === null || !(await carriesName(f.title, answer));
  if (!answer) return { row: null, unsure };
  if (answer.fileSize !== f.size) {
    const now = await statOf(f.file);
    if (now?.size === f.size && now.mtime.getTime() === f.mtime) return null;
  }
  const row = { ...answer };
  // a transcript with no folder of its own is given the one it was asked with, which the listing leaves out
  if (row.cwd === dir) delete row.cwd;
  return { row, unsure };
}

/**
 * Whether the listing's leaving `f` out may be kept: by a rule, not for a read that failed.
 * @param {Sdk} sdk @param {File} f @param {Kept['after'] | null} after @param {Map<string, File>} files
 */
async function leftOut(sdk, f, after, files) {
  if (!f.size) return true;
  if (after === null) return false;
  if (after && (await handedOver(f, after, files))) return true;
  const dir = await dirOf(f.folder);
  const answer = await sdk.getSessionInfo(f.id, dir === null ? undefined : { dir });
  return !answer || answer.fileSize !== f.size;
}

const newestFirst = (/** @type {Row} */ a, /** @type {Row} */ b) =>
  b.lastModified - a.lastModified || (b.sessionId < a.sessionId ? -1 : b.sessionId > a.sessionId ? 1 : 0);

/** @param {{ root?: () => string, cache?: ReturnType<typeof rowCache> }} [o] */
function createSessionRows({ root = projectsRoot, cache = rowCache(root) } = {}) {
  /** @type {WeakMap<object, string>} a row handed out -> the transcript it is of */
  const origin = new WeakMap();
  /** A copy a caller may write into. */
  const hand = (/** @type {Row} */ row, /** @type {string | undefined} */ key) => {
    const copy = { ...row };
    if (key) origin.set(copy, key);
    return copy;
  };

  /** The SDK's full listing, and what it says of each transcript kept. */
  async function listed(/** @type {Sdk} */ sdk, /** @type {() => Promise<Row[]>} */ full, /** @type {Map<string, File>} */ files) {
    const rows = await full();
    const here = new Set([...files.values()].map((f) => f.id));
    // a session no transcript here explains: the SDK looks somewhere this does not, or it was made just now. Nothing is
    // kept, so the next pass is the SDK's again, and no chat drops out of the list
    if (rows.some((r) => !here.has(r.sessionId))) {
      cache.prune(() => false);
      return rows.map((r) => hand(r, undefined));
    }
    const byId = new Map(rows.map((r) => [r.sessionId, r]));
    const kept = cache.entries();
    /** @type {Map<string, string>} */
    const from = new Map();
    await batched([...files], async ([key, f]) => {
      const old = holds(kept.get(key), f, files) ? /** @type {{ value: Kept }} */ (kept.get(key)).value : null;
      const after = old ? old.after : await continuedIn(f, files);
      const row = byId.get(f.id);
      const its = !!row && row.fileSize === f.size && row.lastModified === f.mtime;
      if (its) from.set(f.id, key);
      // another copy of the session is the listed one: this one's own row stays, or is asked for
      else if (row && old) return;
      /** @type {Answer | null} */
      let value = null;
      if (its) {
        // listed although it was handed to a conversation, or a read here failed: asked again next pass
        const doubt = after === null || (!!after && (await handedOver(f, after, files))) || !(await carriesName(f.title, row));
        if (!doubt) value = { row: { ...row } };
      } else if (row) value = await ask(sdk, f, files, false);
      else if (old?.row === null || (await leftOut(sdk, f, after, files))) value = { row: null };
      if (value && !value.unsure) cache.set(key, f.sig, { row: value.row, after: after ?? undefined, cwd: old?.cwd });
      else cache.delete(key);
    });
    return rows.map((r) => hand(r, from.get(r.sessionId)));
  }

  /**
   * Every session, newest first, as the SDK's listing gives them.
   * @param {Sdk} sdk @param {() => Promise<Row[]>} full the SDK's full listing
   * @returns {Promise<Row[]>}
   */
  async function all(sdk, full) {
    const files = await walk(root());
    cache.prune((key) => files.has(key));
    const kept = cache.entries();
    const stale = [...files].filter(([key, f]) => !holds(kept.get(key), f, files));
    if (!kept.size || stale.length > MOST_ASKED || stale.some(([key]) => kept.get(key)?.value.after)) return listed(sdk, full, files);
    const answers = await batched(stale, ([key, f]) => ask(sdk, f, files, !!kept.get(key)?.value.row));
    if (answers.includes(null)) return listed(sdk, full, files);
    /** @type {Map<string, Row>} rows this pass shows and does not keep */
    const once = new Map();
    for (const [i, [key, f]] of stale.entries()) {
      const { row, unsure } = /** @type {Answer} */ (answers[i]);
      if (!unsure) cache.set(key, f.sig, { row });
      else {
        cache.delete(key);
        if (row) once.set(key, row);
      }
    }
    /** @type {[Row, string][]} */
    const found = [];
    for (const key of files.keys()) {
      const row = once.get(key) ?? kept.get(key)?.value.row;
      if (row) found.push([row, key]);
    }
    found.sort(([a], [b]) => newestFirst(a, b));
    const seen = new Set();
    return found.filter(([r]) => !seen.has(r.sessionId) && seen.add(r.sessionId)).map(([r, key]) => hand(r, key));
  }

  /**
   * The folder a handed-out row lacks: looked for once while its transcript stays the same, and again after a look
   * that failed.
   * @param {object} row
   * @param {(failed: () => void) => Promise<string | undefined>} look `failed`: the folder could not be looked for
   */
  async function folder(row, look) {
    const key = origin.get(row);
    const value = key === undefined ? undefined : cache.entries().get(key)?.value;
    if (value?.cwd !== undefined) return value.cwd ?? undefined;
    let failed = false;
    const cwd = await look(() => {
      failed = true;
    });
    if (value && !failed) {
      value.cwd = cwd ?? null;
      cache.touched(value);
    }
    return cwd;
  }

  return { all, folder };
}

module.exports = { createSessionRows, rowCache, sdkVersion, MOST_ASKED };
