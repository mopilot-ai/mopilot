// Native whole/cut Claude forks and durable linked forks: SDK conversation remapping, then linked transcript placement in the child's project.
const { fs } = require('../../platform/ports/fs.cjs');
const path = require('node:path');
const { noteIgnored } = require('../../ignored.cjs');
const { markOwnSession } = require('./ownSessions.cjs');
const { sameTitle } = require('./userTitle.cjs');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ANY_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Claude's project keys use real paths, macOS NFC and a signed 31-based hash after the first 200 slug characters. */
async function projectFolder(cwd, io = fs.promises, platform = process.platform) {
  const full = path.resolve(cwd);
  const resolved = await io.realpath(full).catch(() => full);
  const canonical = platform === 'darwin' ? resolved.normalize('NFC') : resolved;
  const slug = canonical.replace(/[^a-zA-Z0-9]/g, '-');
  if (slug.length <= 200) return slug;
  let hash = 0;
  for (let i = 0; i < canonical.length; i++) hash = ((hash << 5) - hash + canonical.charCodeAt(i)) | 0;
  return `${slug.slice(0, 200)}-${Math.abs(hash).toString(36)}`;
}

/** Legacy flat agent files are copied only when an actual native Agent/Task result in this conversation names them. */
function referencedAgents(text) {
  const records = text
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const content = (r) => (Array.isArray(r.message?.content) ? r.message.content : []);
  const calls = new Set(
    records.flatMap((r) =>
      content(r)
        .filter((b) => b?.type === 'tool_use' && ['Agent', 'Task'].includes(b.name))
        .map((b) => b.id),
    ),
  );
  const ids = new Set();
  for (const record of records)
    for (const block of content(record)) {
      if (block?.type !== 'tool_result' || !calls.has(block.tool_use_id)) continue;
      const id = record.toolUseResult?.agentId;
      if (typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id)) ids.add(id);
      if (typeof block.content === 'string')
        for (const match of block.content.matchAll(/\bagentId:\s*([a-zA-Z0-9_-]+)/g)) ids.add(match[1]);
    }
  return [...ids];
}

/**
 * Repoint only transcript routing fields; user text stays intact, and so do the SDK's remapped message identities unless
 * `keepIds`: a moved chat goes on as the same conversation, so each message keeps the id its saved diffs, bookmarks and
 * open windows know it by, and the chat its name.
 */
function inFolder(text, cwd, sessionId, keepIds = false) {
  /** @type {Map<string, string>} a copied message's new id -> the one it was copied from */
  const was = new Map();
  const copy =
    text
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const record = JSON.parse(line);
        if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Invalid copied Claude transcript');
        if ('cwd' in record) record.cwd = cwd;
        if ('sessionId' in record) record.sessionId = sessionId;
        if (keepIds && record.forkedFrom) was.set(record.uuid, record.forkedFrom.messageUuid);
        return JSON.stringify(keepIds ? sameTitle(record) : record);
      })
      .join('\n') + '\n';
  return was.size ? copy.replace(ANY_UUID, (id) => was.get(id) ?? id) : copy;
}

/**
 * The largest transcript a session is copied from: the SDK copies it in the memory of this process, which a larger one would end, and its
 * folder is written into it as one string, which can be no longer.
 */
const COPY_MAX = 512 * 1024 * 1024;

/** @param {string} file */
async function assertCopyable(file, io = fs.promises) {
  if ((await io.stat(file)).size > COPY_MAX) throw new Error('This chat is too large to copy');
}

/**
 * The source's located project root owns the copy, including when the active login changed. The SDK does the
 * supported UUID/chain remapping; its mutation API copies within the source project, which is moved before resume.
 * With `mark` (the app's and the Host's harness), the new session gets MoPilot's mark (ownSessions.cjs) as soon as the SDK names it.
 * `upTo`: the message the copy ends with; without it the whole conversation is copied.
 */
function createLinkedClaudeFork({ sdk, findTranscript, io = fs.promises, mark = false }) {
  return async (
    sessionId,
    cwd,
    /** @type {{ check?: () => void, validate?: (id: string) => void, keepIds?: boolean, upTo?: string }} */ options = {},
  ) => {
    const { check, validate, keepIds, upTo } = options;
    const source = await findTranscript(sessionId);
    if (!source) throw new Error('Cannot fork: the parent transcript was not found');
    await assertCopyable(source, io);
    const { forkSession } = await sdk();
    check?.();
    const result = await forkSession(sessionId, upTo ? { upToMessageId: upTo } : undefined);
    const id = result?.sessionId;
    if (typeof id !== 'string' || !UUID.test(id) || id === sessionId)
      throw new Error('Cannot fork: the SDK returned an invalid new session id');
    // the chat resumes this new transcript from now on: it is MoPilot's, never a session started outside it
    if (mark) await markOwnSession(id);
    validate?.(id);
    const originalCopy = path.join(path.dirname(source), `${id}.jsonl`);
    const targetDir = path.join(path.dirname(path.dirname(source)), await projectFolder(cwd, io));
    const target = path.join(targetDir, `${id}.jsonl`);
    const sourceAgents = path.join(path.dirname(source), sessionId, 'subagents');
    const targetAgents = path.join(targetDir, id, 'subagents');
    let written = false;
    let agentsOwned = false;
    try {
      const text = inFolder(await io.readFile(originalCopy, 'utf8'), cwd, id, keepIds);
      const legacyAgents = referencedAgents(text);
      await io.mkdir(targetDir, { recursive: true, mode: 0o700 });
      // A copied UUID is unique; an unexpected existing destination is never overwritten.
      await io.writeFile(target, text, { flag: target === originalCopy ? 'w' : 'wx', mode: 0o600 });
      written = true;
      const hasAgents = await io.stat(sourceAgents).then(
        () => true,
        (error) => {
          if (error?.code !== 'ENOENT') throw error;
          return false;
        },
      );
      if (hasAgents || legacyAgents.length) {
        // Reserve this identity before copying, so rollback never deletes somebody else's pre-existing directory.
        await io.mkdir(path.dirname(targetAgents), { mode: 0o700 });
        agentsOwned = true;
        if (hasAgents) await io.cp(sourceAgents, targetAgents, { recursive: true, errorOnExist: true, force: false });
        if (legacyAgents.length) await io.mkdir(targetAgents, { recursive: true, mode: 0o700 });
        for (const agent of legacyAgents) {
          const file = `agent-${agent}.jsonl`;
          const legacy = path.join(path.dirname(source), file);
          const exists = await io.stat(legacy).then(
            () => true,
            (error) => {
              if (error?.code !== 'ENOENT') throw error;
              return false;
            },
          );
          if (!exists) continue;
          await io.copyFile(legacy, path.join(targetAgents, file), fs.constants.COPYFILE_EXCL).catch((error) => {
            // A modern copy already present is authoritative over its legacy spelling.
            if (error?.code !== 'EEXIST') throw error;
          });
        }
      }
      if (target !== originalCopy) await io.unlink(originalCopy);
      return { sessionId: id };
    } catch (error) {
      // Only paths owned by the SDK-assigned new identity are removed, never the parent or a pre-existing target.
      const cleanup = [originalCopy, ...(written ? [target] : []), ...(agentsOwned ? [path.join(targetDir, id)] : [])];
      for (const file of new Set(cleanup))
        await io
          .rm(file, { recursive: true, force: true })
          .catch((failure) => noteIgnored('clean an incomplete linked Claude fork', failure));
      throw error;
    }
  };
}

module.exports = { createLinkedClaudeFork, assertCopyable, COPY_MAX, inFolder, projectFolder, referencedAgents };
