// Which file input an upload goes to (browser_file_upload in the built-in browser and the user's Chrome): the ref's own input, the file chooser the page opened, or the hidden input beside the button a ref names (#5927).
const { ToolError } = require('../contract/registry.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { stale } = require('./hostUtil.cjs');

/** @typedef {import('./host.cjs').Tab} Tab */

// Run on the element a ref names: the file input it stands for, or null. Sites hide the real input from the
// accessibility tree (aria-hidden, sr-only, display:none) and show a button or a label: the element itself or a
// label's control, and with `near` the one file input in the nearest of a few ancestors (two there are ambiguous: null).
const FILE_INPUT_OF = `function (near) {
  const isFile = (e) => !!e && e.localName === 'input' && e.type === 'file';
  if (isFile(this)) return this;
  if (isFile(this.control)) return this.control;
  for (let at = this, up = 0; near && at && up < 4; at = at.parentNode, up++) {
    const inside = typeof at.querySelectorAll === 'function' ? at.querySelectorAll('input[type=file]') : [];
    if (inside.length) return inside.length === 1 ? inside[0] : null;
  }
  return null;
}`;

/**
 * Sets files on the input a ref names (or the input of the label it names); else on the chooser the page opened (the
 * button the ref names opened it, and an input that merely sits near the button may be another one); else on the one
 * file input beside the button. `files` are already checked.
 * @param {Tab} tab
 * @param {string | null} ref
 * @param {string[]} files
 */
async function setFiles(tab, ref, files) {
  const chooser = tab.fileChooser?.backendNodeId != null ? tab.fileChooser : null;
  const objects = /** @type {{ objectId: string, sessionId: string }[]} */ ([]);
  try {
    const input = ref ? await fileInputOf(tab, ref, !chooser, objects) : null;
    if (input) await tab.send('DOM.setFileInputFiles', { files, objectId: input }, objects[0].sessionId);
    else if (chooser) await tab.send('DOM.setFileInputFiles', { files, backendNodeId: chooser.backendNodeId }, chooser.frameSession);
    else if (ref)
      throw new ToolError(
        `${ref} is not a file input and none is beside it. Click it so the page opens its file chooser, then upload again: the chooser takes the files.`,
        'bad_args',
      );
    else throw new ToolError('Name the file input with a ref (no file chooser is open).', 'bad_args');
    tab.fileChooser = null;
  } finally {
    for (const o of objects)
      tab.send('Runtime.releaseObject', { objectId: o.objectId }, o.sessionId).catch((e) => noteIgnored('release an upload target', e));
  }
}

/**
 * The file input a ref stands for, as a remote object id in the ref's frame, or null. The objects it makes go in `objects`.
 * @param {Tab} tab
 * @param {string} ref
 * @param {boolean} near whether an input beside the element counts
 * @param {{ objectId: string, sessionId: string }[]} objects
 */
async function fileInputOf(tab, ref, near, objects) {
  const sessionId = tab.frameOf(ref);
  const contextId = await tab.agent('state', {}, sessionId).then(() => (sessionId ? tab.frames.get(sessionId).world : tab.world));
  const r = await tab.send(
    'Runtime.evaluate',
    {
      expression: `globalThis.__mopilotAgent.element(${JSON.stringify(ref)}${tab.refHints.arg([ref], sessionId)})`,
      contextId,
      returnByValue: false,
    },
    sessionId,
  );
  const objectId = r?.result?.objectId;
  if (!objectId) throw stale(ref);
  objects.push({ objectId, sessionId });
  const found = await tab.send(
    'Runtime.callFunctionOn',
    { objectId, functionDeclaration: FILE_INPUT_OF, arguments: [{ value: near }], returnByValue: false },
    sessionId,
  );
  const input = found?.result?.objectId;
  if (input) objects.push({ objectId: input, sessionId });
  return input ?? null;
}

module.exports = { setFiles, FILE_INPUT_OF };
