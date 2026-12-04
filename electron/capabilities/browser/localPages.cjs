// The local HTML pages the user opened from a click in the built-in browser: the only file: addresses a tab may show.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { isWebUrl } = require('../../../shared/browser.mjs');

/** Hrefs main handed out for a click; nothing else with a file: scheme loads, so a page can never steer a tab to a file. */
const allowed = new Set();

/**
 * The file: address for an absolute .html/.htm file that exists, remembered as loadable; null for anything else.
 * The caller says whether a regular file is there (app/ipc reads the file system; this domain does not).
 * @param {unknown} file
 * @param {(file: string) => boolean} isFile
 * @returns {string | null}
 */
function allowLocalPage(file, isFile) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.html?$/i.test(file)) return null;
  try {
    if (!isFile(file)) return null;
  } catch {
    return null;
  }
  const href = pathToFileURL(file).href;
  allowed.add(href);
  return href;
}

/** Whether a tab may show this address: a web page, or exactly a local page the user opened (its #fragment aside). */
function isPaneAddress(url) {
  if (isWebUrl(url)) return true;
  return typeof url === 'string' && url.startsWith('file:') && allowed.has(url.split('#')[0].split('?')[0]);
}

module.exports = { allowLocalPage, isPaneAddress };
