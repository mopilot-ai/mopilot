// The local HTML pages the user opened from a click in the built-in browser: the only file: addresses a tab may show.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { isWebUrl } = require('../../../shared/browser.mjs');
const { noteIgnored } = require('../../ignored.cjs');

/** Hrefs main handed out for a click; nothing else with a file: scheme loads, so a page can never steer a tab to a file. */
const allowed = new Set();

/** A script from the server's root (`/src/main.ts`): as a file it is the disk's root, so the page never starts. */
const ROOT_SCRIPT = /<script\b[^>]*?\ssrc\s*=\s*["']?\/(?![/\\])/i;
/** A <base> at a server's address sends root paths there, so they may load after all (a relative one changes nothing). */
const BASE = /<base\b[^>]*?\shref\s*=\s*["']?(?:(?!file:)[a-z][\w+.-]*:)?\/\//i;

/**
 * Whether a page needs its dev server: a Vite or similar entry (this repository's own index.html is one) loads its
 * scripts from the server's root, which as a file: address is the disk's root, and stays on its placeholder forever.
 * @param {string} html
 */
function needsServer(html) {
  return ROOT_SCRIPT.test(html) && !BASE.test(html);
}

/**
 * The file: address for an absolute .html/.htm file that exists, remembered as loadable; { needsServer: true } for a
 * page that can't start from the disk (it opens as source instead); null for anything else.
 * The caller says whether a regular file is there and reads its start (app/ipc reads the file system; this domain does
 * not). A read that fails says nothing about the page, so it loads as before.
 * @param {unknown} file
 * @param {(file: string) => boolean} isFile
 * @param {(file: string) => string} [read]
 * @returns {string | { needsServer: true } | null}
 */
function allowLocalPage(file, isFile, read) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.html?$/i.test(file)) return null;
  try {
    if (!isFile(file)) return null;
  } catch {
    return null;
  }
  let html = '';
  try {
    html = read ? read(file) : '';
  } catch (error) {
    // unread: nothing known against it, so it loads
    noteIgnored("read a clicked local page's start", error);
  }
  if (needsServer(html)) return { needsServer: true };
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
