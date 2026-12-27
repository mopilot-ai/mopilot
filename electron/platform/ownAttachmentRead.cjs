// Tells whether every file a harness reads is one this chat's own sent message kept (a pasted text, a sent picture), which needs no permission question; the keeper (chatPictures.cjs) answers for one file.

/**
 * @param {(file: string) => Promise<boolean> | boolean} own the keeper's answer for one file of this chat
 * @param {unknown[]} files the paths the tool reads
 */
async function allOwnAttachments(own, files) {
  if (!files.length) return false;
  for (const file of files) {
    if (typeof file !== 'string') return false;
    try {
      if (!(await own(file))) return false;
    } catch {
      return false;
    }
  }
  return true;
}

module.exports = { allOwnAttachments };
