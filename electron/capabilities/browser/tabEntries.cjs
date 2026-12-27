// What a tab's buffers keep of a CDP event (tab.cjs): a console line (a console call, an uncaught exception, marked `uncaught` for what an action broke, or a browser log entry) and a request.
const { PASSKEY_SIGNAL } = require('./passkeys.cjs');
const { doing } = require('./pageProblems.cjs');
const { BUFFER_MAX } = require('./hostUtil.cjs');

/**
 * What a console call, an uncaught exception or a browser log entry says; null for the passkey watch's own reports to main (passkeys.cjs), not the page's.
 * @param {string} method @param {any} p
 * @returns {{ level: string, text: string, source: string, uncaught?: true } | null}
 */
function lineOf(method, p) {
  if (method === 'Runtime.exceptionThrown') {
    const d = p.exceptionDetails || {};
    return {
      level: 'error',
      uncaught: true,
      text: d.exception?.description || d.text || 'Uncaught exception',
      source: d.url ? `${d.url}:${(d.lineNumber ?? 0) + 1}` : '',
    };
  }
  if (method === 'Log.entryAdded') {
    const e = p.entry || {};
    return {
      level: e.level === 'warning' ? 'warning' : e.level === 'error' ? 'error' : e.level === 'verbose' ? 'debug' : 'log',
      text: e.text || '',
      source: e.url || e.source || '',
    };
  }
  const text = (p.args || [])
    .map((a) =>
      a.value !== undefined
        ? typeof a.value === 'string'
          ? a.value
          : JSON.stringify(a.value)
        : a.unserializableValue || a.description || a.type,
    )
    .join(' ');
  if (text.startsWith(PASSKEY_SIGNAL)) return null;
  const frame = p.stackTrace?.callFrames?.[0];
  const level =
    p.type === 'error' || p.type === 'assert' ? 'error' : p.type === 'warning' ? 'warning' : p.type === 'debug' ? 'debug' : 'log';
  return { level, text, source: frame ? `${frame.url}:${frame.lineNumber + 1}` : '' };
}

/** How many lines of a tab are known by their time: more than Chrome keeps of a page (1000 of what its scripts said and 1000 of what the browser said of it) and of a frame of another site in it. */
const HEARD_MAX = 5000;

/**
 * Takes a line up in the tab's console buffer, once. Chrome keeps what a page logged and threw, and tells of all of it again whenever the debugger is attached, so in every turn. A line is known by its
 * time, which has microseconds, also when the buffer has let it go. One that is new but from before the debugger was attached happened while nobody listened: it goes with the action that was at work
 * then; if there was none, it may as well have been the user's doing as the page's own ('before').
 * @param {any} tab @param {string} method a CDP event: Runtime.consoleAPICalled, Runtime.exceptionThrown or Log.entryAdded @param {any} p its params
 */
function noteLine(tab, method, p) {
  const line = lineOf(method, p);
  const stamp = p.timestamp ?? p.entry?.timestamp;
  const { from, lines } = tab.heard;
  const key = `${stamp} ${line?.text.length}`;
  if (!line || lines.has(key)) return;
  if (stamp) lines.add(key);
  if (lines.size > HEARD_MAX) lines.delete(lines.values().next().value);
  const late = stamp < from;
  const at = late ? stamp : Date.now();
  const by = line.uncaught && doing(tab, at);
  tab.console.push({ at, ...line, ...(by && { page: tab.url, by: late && by === 'page' ? 'before' : by }) });
  if (tab.console.length > BUFFER_MAX) tab.console.shift();
}

/**
 * @param {any} p Network.requestWillBeSent's params @param {string} sessionId @param {any} tab
 * @param {any} [hop] the entry it takes the place of: the same request before the site sent it on (a redirect), whose doing it stays
 */
const requestEntry = (p, sessionId, tab, hop) => ({
  id: p.requestId,
  sessionId,
  method: p.request?.method || 'GET',
  url: p.request?.url || '',
  type: p.type || '',
  page: tab.url,
  by: hop?.by ?? doing(tab),
  started: Date.now(),
  status: null,
  mime: '',
  error: null,
  ms: null,
});

/**
 * Notes that a request is over. Chrome also calls one cancelled whose answer has no body (a 204, a bare 500) when the page looks at the status alone: a request that was answered has not failed by that.
 * @param {any} r its entry @param {string} method @param {any} p Network.loadingFinished's or Network.loadingFailed's params
 */
function endRequest(r, method, p) {
  r.ms = Date.now() - r.started;
  if (method === 'Network.loadingFailed' && !(p.canceled && r.status)) r.error = p.canceled ? 'canceled' : p.errorText || 'failed';
}

module.exports = { noteLine, requestEntry, endRequest };
