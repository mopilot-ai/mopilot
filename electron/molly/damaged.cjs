// What the page says when the bots store cannot be used: plain words, never the database's own message or a path. No Electron imports.

/** @param {'newer' | 'damaged'} code */
function damagedWords(code) {
  return code === 'newer'
    ? 'These bots were made by a newer MoPilot. Update MoPilot to open them.'
    : 'Your bots could not be read. A copy was kept.';
}

module.exports = { damagedWords };
