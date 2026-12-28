// The extension's options page (design D5, #1632): the connection's state in one line and its one next step, as Claude in Chrome and ChatGPT show theirs; the pairing code only under Advanced.
//
// Pairing needs no code: Connect (or MoPilot opening this page with `#pair=host`) asks MoPilot's native host,
// and MoPilot asks the user "Allow Chrome to connect?" (electron/capabilities/browser/
// chromePairOffers.cjs). Where no host is installed (Linux, a developer build), MoPilot opens the page with
// `#pair=<one-time claim code>`: the code goes into Advanced's field, out of the address bar, and nothing pairs until
// the user presses Connect. Web pages cannot open this page (it is not web-accessible), so only MoPilot or the user
// can offer a code. One state shows at a time, read from the background's answer and that offer alone.
import { parseClaimCode, parsePairingCode } from './protocol.mjs';
import { StatusFollow, restartExtension } from './statusFollow.mjs';
import { markWakePage } from './wakePage.mjs';

/** What the page shows for each status: tone (the dot), the line, and whether Connect is the next step. */
export const VIEWS = Object.assign(Object.create(null), {
  connected: { tone: 'ok', text: 'Connected to MoPilot', connect: false },
  asking: { tone: 'wait', text: 'Allow it in MoPilot to finish connecting.', connect: false },
  connecting: { tone: 'wait', text: 'Connecting…', connect: false },
  offline: { tone: 'off', text: "MoPilot isn't open.", connect: false, launch: true },
  starting: { tone: 'wait', text: 'Starting MoPilot…', connect: false },
  unpaired: { tone: 'off', text: 'Not connected', connect: true },
  unauthorized: { tone: 'off', text: 'Not connected', connect: true },
  // another profile's extension took the connection: this one waits until the user picks it
  replaced: { tone: 'off', text: 'MoPilot is using another Chrome profile.', connect: false, use: true },
  // the two speak different protocol versions: the older side updates
  updateExtension: { tone: 'error', text: 'Extension update required.', connect: false, update: true },
  updateApp: { tone: 'error', text: 'MoPilot update required.', connect: false, download: true },
  updating: { tone: 'wait', text: 'Updating…', connect: false },
  missing: { tone: 'off', text: "MoPilot isn't set up on this computer.", connect: false, download: true },
  // where there is no native host (Linux, an older MoPilot on Windows) or none MoPilot trusts, Connect is in MoPilot: it opens this page with a code (`offered`)
  byHand: { tone: 'off', text: "Press Connect in MoPilot's Settings → Browser.", connect: false, download: true },
  offered: { tone: 'wait', text: 'MoPilot asks to use this Chrome.', connect: true },
  closed: { tone: 'off', text: "MoPilot isn't open.", connect: false },
  // its background never came up: only this page can start the extension again (statusFollow.mjs)
  stopped: { tone: 'error', text: "The extension didn't start.", connect: false, restart: true },
});

/**
 * How soon the page asks again while a status may change by itself: the background's word that the connection changed is
 * missed while it sleeps, and MoPilot asking the user is no such change. Without this "Connecting…" stayed after Pair
 * even once connected, and a page opened before the extension's first ask came back stayed "Not connected" while MoPilot
 * was asking (seen in Chrome).
 */
export const FOLLOW_MS = {
  connecting: 1_000,
  asking: 1_000,
  starting: 1_000,
  unpaired: 2_000,
  unauthorized: 2_000,
  offline: 5_000,
  'update-required': 5_000,
};

/** The statuses in which a code MoPilot offers is the next step. */
const OPEN_TO_OFFERS = new Set(['unpaired', 'unauthorized', 'offline']);
/** Whether the code MoPilot offers, for `port` (0: none), is the next step: also while the extension still tries a port that isn't MoPilot's any more. */
const takes = (/** @type {any} */ r, /** @type {number} */ port) =>
  port > 0 && (OPEN_TO_OFFERS.has(String(r?.status)) || (r?.status === 'connecting' && r.port !== port));

/** The connection's own view: an update one side needs, MoPilot not installed, or the status as it is. */
function baseOf(/** @type {any} */ r) {
  if (r?.status === 'update-required') return r.update === 'app' ? VIEWS.updateApp : r.updating ? VIEWS.updating : VIEWS.updateExtension;
  if (r?.missing) return VIEWS.missing;
  if (r?.byHand) return r.status === 'offline' && !r.refused ? VIEWS.closed : VIEWS.byHand;
  return VIEWS[String(r?.status)] ?? VIEWS.connecting;
}

/**
 * The one state the background's answer shows: an error with the button that fixes it, MoPilot asking the user, or the connection's status.
 * @param {{ status?: string, error?: string, asking?: boolean, starting?: boolean, update?: string, updating?: boolean, missing?: boolean, byHand?: boolean, refused?: boolean } | undefined} r
 * @param {number} [offered] MoPilot opened the page with a code for this port, and nobody used it yet: Connect uses it
 */
export function viewOf(r, offered = 0) {
  const base = takes(r, offered) ? VIEWS.offered : baseOf(r);
  if (r?.error) return { ...base, tone: 'error', text: r.error };
  if (r?.asking && r.status !== 'connected') return VIEWS.asking;
  if (r?.starting && r.status !== 'connected') return VIEWS.starting;
  return base;
}

/**
 * Starts the page in its window (`g`: chrome, document, location, history, setTimeout, clearTimeout), whose timers it
 * calls on the window itself. `onConnection`: the connection came up or went (the settings tabs read MoPilot's again).
 * @param {any} g @param {{ onConnection?: () => void }} [o]
 */
export function startOptions(g, o = {}) {
  const { chrome, document, location, history } = g;
  const $ = (id) => document.getElementById(id);
  /** Sets an element the page may not have: a page without Advanced or the pin tip. */
  const on = (id, f) => {
    const el = $(id);
    if (el) f(el);
  };
  /** @type {boolean | undefined} as the last answer had it; undefined before the first */
  let connected;
  const show = (/** @type {any} */ answer) => {
    const r = status.shown(answer);
    const now = r?.status === 'connected';
    // what a line under the code field speaks of is over once the connection changes; the first answer changes nothing
    if (connected !== undefined && now !== connected) hint('');
    if (now !== !!connected) o.onConnection?.();
    connected = now;
    steps(r);
    if (now) offer = null;
    void woke?.(now);
    const v = viewOf(r, offer?.port);
    $('dot').className = `dot ${v.tone}`;
    $('line').textContent = v.text;
    $('connect').hidden = !v.connect;
    on('launch', (el) => {
      el.hidden = !v.launch;
    });
    on('use', (el) => {
      el.hidden = !v.use;
    });
    on('update', (el) => {
      el.hidden = !v.update;
    });
    on('download', (el) => {
      el.hidden = !v.download;
    });
    on('restart', (el) => {
      el.hidden = !v.restart;
    });
    $('disconnect').hidden = r?.status !== 'connected';
    // the port is a detail for whoever pairs by hand: under Advanced only
    on('port', (el) => {
      el.textContent = r?.port ? `Port ${r.port}` : '';
    });
    // a status still settling is asked again, and so is one nobody gave, under an error too
    const settling = r?.status === 'connected' ? r.status : r?.asking ? 'asking' : r?.starting ? 'starting' : r?.status;
    // the checklist also waits for the user to pin it, which Chrome tells no page about
    const settled = welcome && !pinned ? FOLLOW_MS.unpaired : 0;
    const ms = !r?.status ? FOLLOW_MS.connecting : Object.hasOwn(FOLLOW_MS, settling) ? FOLLOW_MS[settling] : settled;
    status.next(ms);
  };
  const status = new StatusFollow(g, show);
  /** A press: what stands under the code's field goes with it, as the line's error does. */
  const send = (/** @type {object} */ message, /** @type {((answer: any) => any) | undefined} */ read = undefined) => {
    hint('');
    return status.press(message, read);
  };
  // opened on install (background.mjs): the page is a checklist too, as ChatGPT's install page is
  const welcome = String(location.hash || '') === '#welcome';
  let tried = false;
  let pinned = false;
  /** @type {any} the background's last answer, for a step that changes between answers (pinning) */
  let last = null;
  const steps = (/** @type {any} */ r) => {
    last = r;
    if (!welcome) return;
    // pinning happens in Chrome's menu, not here: read again with every answer while the checklist shows
    if (!pinned) readPin();
    tried ||= r?.opened === true;
    on('welcome', (el) => {
      el.hidden = false;
    });
    on('step-connect', (el) => {
      el.className = r?.status === 'connected' ? 'done' : '';
    });
    on('step-pin', (el) => {
      el.className = pinned ? 'done' : '';
    });
    on('step-try', (el) => {
      el.className = tried ? 'done' : '';
    });
  };
  const hint = (/** @type {string} */ text) =>
    on('hint', (el) => {
      el.textContent = text;
    });
  /** Pairs with the code in the field. What is wrong with it is said under the field, once the page shows the rest of the answer: the line above stays the connection's. */
  const pair = async () => {
    let wrong = '';
    const code = $('code').value;
    if (code === offer?.code) offer = null;
    await send({ type: 'pair', code }, (answer) => {
      wrong = answer?.error ?? '';
      return answer && { ...answer, error: undefined };
    });
    if (wrong) hint(wrong);
  };
  const asked = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
  const offered = asked.get('pair');
  if (offered || welcome) history.replaceState(null, '', location.pathname);
  // opened only to wake the extension: it goes once that is done
  const woke = asked.has('wake') ? markWakePage(g) : null;
  /** @type {{ code: string, port: number } | null} the code MoPilot offered where it has no native host, until Connect used it */
  let offer = null;
  if (offered && offered !== 'host') {
    const read = parseClaimCode(offered) ?? parsePairingCode(offered);
    offer = read && { code: offered, port: read.port };
    on('code', (el) => {
      el.value = offer?.code ?? '';
    });
    on('advanced', (el) => {
      el.open = !offer;
    });
    hint(offer ? 'MoPilot on this computer offered this code.' : "That isn't a MoPilot pairing code.");
  }
  $('connect').addEventListener('click', () => {
    const message = offer ? { type: 'pair', code: offer.code } : { type: 'connect' };
    offer = null;
    return send(message);
  });
  on('launch', (el) => el.addEventListener('click', () => send({ type: 'launch' })));
  on('use', (el) => el.addEventListener('click', () => send({ type: 'useThis' })));
  on('update', (el) => el.addEventListener('click', () => send({ type: 'update' })));
  on('download', (el) => el.addEventListener('click', () => send({ type: 'download' })));
  on('restart', (el) => el.addEventListener('click', () => void restartExtension(chrome, welcome ? '#welcome' : '')));
  $('disconnect').addEventListener('click', () => send({ type: 'unpair' }));
  on('pair', (el) => el.addEventListener('click', pair));
  on('code', (el) =>
    el.addEventListener('keydown', (/** @type {any} */ e) => {
      if (e.key === 'Enter' && !e.isComposing) void pair();
    }),
  );
  on('try', (el) => el.addEventListener('click', () => send({ type: 'try' })));
  // the pin tip, as both vendors give it: only where the page can tell the extension isn't on the toolbar
  function readPin() {
    on('pin', (el) =>
      Promise.resolve(chrome.action?.getUserSettings?.())
        .then((s) => {
          el.hidden = s?.isOnToolbar !== false;
          if (s?.isOnToolbar === true && !pinned) {
            pinned = true;
            steps(last);
          }
        })
        // the tip is a convenience: without Chrome's answer it stays hidden
        .catch((error) => console.warn("MoPilot: couldn't read whether it is on the toolbar:", error)),
    );
  }
  readPin();
  const refresh = () => status.ask();
  // the background says when the connection changes: a connected page asks for nothing by itself, and MoPilot may quit
  chrome.runtime.onMessage.addListener((/** @type {any} */ m) => {
    if (m?.type === 'panelEvent' && m.event?.kind === 'status') void refresh();
  });
  // opened by MoPilot for its native host: ask it now, so MoPilot asks the user
  return { refresh, ready: offered === 'host' ? send({ type: 'connect', by: 'page' }) : refresh() };
}
