// Hands local files to a page's file input over CDP when Chrome refuses DOM.setFileInputFiles for want of file-URL access (#5871).
//
// MoPilot's own extension asks for no host permissions, so Chrome never offers it "Allow access to file URLs" and
// refuses every DOM.setFileInputFiles with "Not allowed". The bytes go to the page instead: the main process reads each
// (already checked) file a chunk at a time into an array only CDP holds a reference to, then a DataTransfer sets the
// input's `files` and the page gets `input` and `change`, as when a person picks the files.
const path = require('node:path');
const { ToolError } = require('../contract/registry.cjs');
const { noteIgnored, messageOf } = require('../../ignored.cjs');
const { fileInfo, fileChunks } = require('../../platform/fsutil.cjs');

/** Raw bytes per Runtime.callFunctionOn: about 5.3 MB of base64, well inside a command's timeout. */
const CHUNK_BYTES = 4 * 1024 * 1024;
/** What one upload may hand over in all: the page holds every byte in memory until the input has them. */
const MAX_TOTAL_BYTES = 512 * 1024 * 1024;

const TYPES = /** @type {Record<string, string>} */ ({
  avif: 'image/avif',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  gif: 'image/gif',
  heic: 'image/heic',
  htm: 'text/html',
  html: 'text/html',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  json: 'application/json',
  m4a: 'audio/mp4',
  m4v: 'video/x-m4v',
  md: 'text/markdown',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  pdf: 'application/pdf',
  png: 'image/png',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  wav: 'audio/wav',
  webm: 'video/webm',
  webp: 'image/webp',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip',
});

/** The MIME type a page sees for a file, by its extension ('' when unknown, as Chrome gives). */
const typeOf = (file) => TYPES[path.extname(file).slice(1).toLowerCase()] ?? '';

// Page functions, run with `this` = the input (or the chunk array). They never reach the page's own scripts.
const KIND = `function () {
  return this && this.localName === 'input' && this.type === 'file' ? (this.multiple ? 'multiple' : 'single') : 'other';
}`;
const HOLDER = 'function () { return []; }';
const APPEND = `function (i, b64) {
  const s = atob(b64);
  const a = new Uint8Array(s.length);
  for (let k = 0; k < s.length; k++) a[k] = s.charCodeAt(k);
  (this[i] || (this[i] = [])).push(a);
}`;
const SET = `function (parts, metas) {
  const dt = new DataTransfer();
  metas.forEach((m, i) => dt.items.add(new File(parts[i] || [], m.name, { type: m.type, lastModified: m.lastModified })));
  this.files = dt.files;
  const took = this.files.length;
  this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
  return took;
}`;
// SET counts what the input holds BEFORE the events: a page's change handler often reads the files and then clears
// the input (value = '') so the same file can be picked again, and a count taken after would call that a refusal (#5926).

/** A page function that threw: what it threw, as an Error. */
function thrown(r) {
  const d = r?.exceptionDetails;
  return new Error(d?.exception?.description || d?.text || 'the page refused the file');
}

/**
 * Sets `params.files` on the input `params` names (objectId, backendNodeId or nodeId), as DOM.setFileInputFiles would.
 * Errors the agent can act on are ToolErrors; anything else (a file that can't be read, a page that throws) is a plain Error.
 * @param {(method: string, params: Record<string, unknown>) => Promise<any>} send a CDP command on the input's target
 * @param {{ files?: unknown, objectId?: string, backendNodeId?: number, nodeId?: number }} params
 */
async function transferFiles(send, params) {
  const files = Array.isArray(params.files) ? params.files.map(String) : [];
  const released = /** @type {string[]} */ ([]);
  const release = () =>
    Promise.all(
      released.map((objectId) =>
        send('Runtime.releaseObject', { objectId }).catch((e) => noteIgnored('release an upload object in Chrome', e)),
      ),
    );
  try {
    let input = params.objectId ?? '';
    if (!input) {
      const node =
        params.backendNodeId != null ? { backendNodeId: params.backendNodeId } : params.nodeId != null ? { nodeId: params.nodeId } : null;
      if (!node) throw new ToolError('Name the file input to upload to.', 'bad_args');
      input = (await send('DOM.resolveNode', node))?.object?.objectId ?? '';
      if (!input) throw new ToolError('The file input is no longer on the page. Take a fresh snapshot.', 'page_changed');
      released.push(input);
    }
    const call = async (target, functionDeclaration, args = [], returnByValue = true) => {
      const r = await send('Runtime.callFunctionOn', {
        objectId: target,
        functionDeclaration,
        arguments: args.map((a) => (a && typeof a === 'object' && 'objectId' in a ? a : { value: a })),
        returnByValue,
      });
      if (r?.exceptionDetails) throw thrown(r);
      return r?.result;
    };

    const kind = (await call(input, KIND))?.value;
    if (kind === 'other') throw new ToolError('That element is not a file input.', 'bad_args');
    if (kind === 'single' && files.length > 1) throw new ToolError('This file input takes one file; upload one at a time.', 'bad_args');

    const stats = await Promise.all(files.map((f) => fileInfo(f)));
    stats.forEach((s, i) => {
      if (!s.isFile) throw new ToolError(`${path.basename(files[i])} is not a file.`, 'bad_args');
    });
    const total = stats.reduce((n, s) => n + s.size, 0);
    if (total > MAX_TOTAL_BYTES)
      throw new ToolError(
        `These files are ${Math.ceil(total / 1024 / 1024)} MB; Chrome uploads at most ${MAX_TOTAL_BYTES / 1024 / 1024} MB at a time.`,
        'too_large',
      );

    const holder = (await call(input, HOLDER, [], false))?.objectId;
    if (!holder) throw new Error("Chrome didn't make room for the file");
    released.push(holder);
    for (let i = 0; i < files.length; i++)
      for await (const chunk of fileChunks(files[i], CHUNK_BYTES)) await call(holder, APPEND, [i, chunk.toString('base64')]);
    const metas = files.map((f, i) => ({ name: path.basename(f), type: typeOf(f), lastModified: Math.round(stats[i].mtimeMs) }));
    const set = (await call(input, SET, [{ objectId: holder }, metas]))?.value;
    if (set !== files.length) throw new Error(`the page took ${set ?? 0} of ${files.length} files`);
    return {};
  } finally {
    await release();
  }
}

/**
 * What an upload the page transfer could not do says. A ToolError (the agent's to fix, or a stopped turn) passes as
 * it is; anything else names the cause, and the file-access switch only for an extension Chrome shows it for.
 * @param {unknown} error
 * @param {string} extension the extension as chrome://extensions lists it
 * @param {boolean} hasSwitch whether Chrome shows that extension "Allow access to file URLs"
 */
function transferRefusal(error, extension, hasSwitch) {
  if (error instanceof ToolError) return error;
  const fix = hasSwitch
    ? ` To let Chrome read the file itself, open chrome://extensions in Chrome, click Details under "${extension}", and turn on "Allow access to file URLs"; then try the upload again.`
    : '';
  return new ToolError(`MoPilot couldn't hand the file to the page: ${messageOf(error)}.${fix}`, 'file_access');
}

module.exports = { transferFiles, transferRefusal, typeOf, CHUNK_BYTES, MAX_TOTAL_BYTES, PAGE_FUNCTIONS: { KIND, HOLDER, APPEND, SET } };
