// pageProblems.cjs: the lines that say what broke in a tab and the model does not know yet (uncaught errors, failed requests to the page's own site), each failure once.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PP = require('../electron/capabilities/browser/pageProblems.cjs');
const { problemLines, callFailed, called, callsOver, acted, openedBy, doing, inOtherHands, siteOf, REACH_MS } = PP;

const T0 = 1_000_000;
mock.timers.enable({ apis: ['Date'], now: T0 });
const clock = (at: number) => mock.timers.setTime(at);

/** A tab of chat c, open at `url`. */
const tab = (url = 'https://a.com/') => ({
  chatId: 'c',
  url,
  openedAt: 0,
  console: [] as any[],
  network: new Map<string, any>(),
  netOrder: [] as string[],
});
/** Where and whose doing something that happens in the tab at `at` is, noted as it comes in (tabEntries.cjs). */
const noted = (t: any, at: number) => {
  clock(at);
  return { page: t.url, by: doing(t) };
};
/** The tab's page throws `text` at `at`. */
const throws = (t: any, at: number, text: string) => t.console.push({ level: 'error', uncaught: true, ...noted(t, at), at, text });
/** The tab's page sends a request at `at` (to a.com, or `url`); it is answered with `status` at once, or not yet (null). */
const sends = (t: any, at: number, method: string, path: string, status: number | null, o: any = {}) => {
  const id = `r${t.netOrder.length}`;
  const ms = status === null && !o.error ? null : 0;
  const url = `https://a.com${path}`;
  t.network.set(id, { id, method, url, ...noted(t, at), type: 'Fetch', started: at, status, error: null, ms, ...o });
  t.netOrder.push(id);
  return t.network.get(id);
};
/** A call that acts on the tab from `at`, 100 ms long: what the page does meanwhile (`during`), and the lines its answer ends with. */
const act = (t: any, at: number, during: (at: number) => unknown = () => undefined, mayRead: (url: string) => boolean = () => true) => {
  clock(at);
  const answered = called('c');
  acted(t);
  during(at + 1);
  clock(at + 100);
  const lines = problemLines(t, at, mayRead);
  answered();
  return lines;
};
/** A call that only looks at the page (a read) at `at`. */
const read = (t: any, at: number, mayRead: (url: string) => boolean = () => true) => {
  clock(at);
  return problemLines(t, at, mayRead);
};
const errors = (...texts: string[]) => `Page errors (${texts.length}): ${texts.join('; ')}.`;
const requests = (...texts: string[]) => `Failed requests (${texts.length}): ${texts.join('; ')}.`;
const before = (text: string) => `${text} (from before this call)`;
const alsoAlone = (text: string) => `${text} (the page also sends this on its own)`;

test('siteOf: the last two labels, three under a country second level, an address or short host whole', () => {
  assert.equal(siteOf('API.Shop.example.com'), 'example.com');
  assert.equal(siteOf('www.shop.co.uk'), 'shop.co.uk');
  assert.equal(siteOf('a.b.xy.uk'), 'xy.uk');
  assert.equal(siteOf('10.0.0.1'), '10.0.0.1');
  assert.equal(siteOf('localhost'), 'localhost');
  assert.equal(siteOf('example.com'), 'example.com');
});

test('nothing broke: no line, nor for a console error that a handler caught, a request still going or one gone from the buffer', () => {
  const t = tab();
  assert.deepEqual(read(t, T0), []);
  assert.deepEqual(
    act(t, T0 + 10, (at) => {
      t.console.push({ level: 'error', at, text: 'console.error text' });
      sends(t, at, 'GET', '/ok', 200);
      sends(t, at, 'POST', '/slow', null);
      t.netOrder.push('gone');
    }),
    [],
  );
});

test('uncaught errors are listed once each, a long one cut with the mark that says how much was left out, more than three counted', () => {
  const t = tab();
  assert.deepEqual(
    act(t, T0, (at) => {
      throws(t, at, 'TypeError: x is undefined\n    at https://a.com/app.js:1:2');
      throws(t, at, 'TypeError: x is undefined\n    at other');
      throws(t, at, '');
    }),
    [errors('TypeError: x is undefined')],
  );
  assert.deepEqual(
    act(t, T0 + 200, (at) => throws(t, at, 'ab '.repeat(200))),
    [errors(`${'ab '.repeat(40).slice(0, 119)}… [+480 chars]`)],
  );
  assert.deepEqual(
    act(t, T0 + 400, (at) => [1, 2, 3, 4, 5].forEach((n) => throws(t, at, `err ${n}`))),
    ['Page errors (5): err 1; err 2; err 3 (+2 more).'],
  );
});

test('failed requests to the page’s own site name method, path and reason; no query, no long id, no path parameter, no other site', () => {
  const t = tab('https://shop.example.com/cart?x=1');
  const id = 'z'.repeat(36);
  const to = (url: string, o: any = {}) => ({ url: `https://${url}`, ...o });
  assert.deepEqual(
    act(t, T0, (at) => {
      sends(t, at, 'POST', '', 500, to(`api.example.com/orders/${id};jsessionid=5/items?token=SECRET`));
      sends(t, at, 'GET', '', null, to('api.example.com/x', { error: 'net::ERR_CONNECTION_RESET' }));
      sends(t, at, 'GET', '', null, to('api.example.com/y', { error: 'weird <thing>' }));
      sends(t, at, 'GET', '', 404, to('ads.other.org/p'));
      sends(t, at, 'GET', '', 500, { url: 'not a url' });
    }),
    [requests('POST /orders/:id/items 500', 'GET /x net::ERR_CONNECTION_RESET', 'GET /y failed')],
  );
});

test('noise is left out: a cancelled, aborted or blocked request, a preflight, a beacon and the favicon', () => {
  const t = tab();
  const quiet = act(t, T0, (at) => {
    sends(t, at, 'GET', '/a', null, { error: 'canceled' });
    sends(t, at, 'OPTIONS', '/b', 403, { type: 'Preflight' });
    sends(t, at, 'POST', '/c', 500, { type: 'Ping' });
    sends(t, at, 'GET', '/favicon.ico?v=2', 404);
    sends(t, at, 'GET', '/file.zip', null, { type: 'Document', error: 'net::ERR_ABORTED' });
    sends(t, at, 'GET', '/e', null, { error: 'net::ERR_BLOCKED_BY_CLIENT' });
  });
  assert.deepEqual(quiet, []);
});

test('a page with no site of its own has no request line, but its errors are listed', () => {
  for (const url of ['about:blank', 'file:///x', 'not a url']) {
    const t = tab(url);
    const lines = act(t, T0, (at) => (throws(t, at, 'boom'), sends(t, at, 'GET', '/x', 500)));
    assert.deepEqual(lines, [errors('boom')], url);
  }
});

test('an action that fails as the one before it did is told again; one that breaks nothing repeats nothing', () => {
  const t = tab();
  for (const at of [T0, T0 + 5000, T0 + 10_000])
    assert.deepEqual(
      act(t, at, () => (sends(t, at + 1, 'POST', '/api/save', 500), throws(t, at + 2, 'Error: not saved'))),
      [errors('Error: not saved'), requests('POST /api/save 500')],
    );
  assert.deepEqual(act(t, T0 + 15_000), []);
});

test('a save the page sends a moment after the answer (typing stopped, an animation ended) is that action’s: each refusal is told with the next answer, a read’s too', () => {
  const t = tab();
  for (const at of [T0, T0 + 5000]) {
    assert.deepEqual(act(t, at), []);
    sends(t, at + 500, 'POST', '/api/save', 500);
    throws(t, at + 500, 'Error: not saved');
    assert.deepEqual(read(t, at + 900), [errors(before('Error: not saved')), requests(before('POST /api/save 500'))]);
    assert.deepEqual(read(t, at + 1000), [], 'once');
  }
});

test('what the page does on its own is not told, also when it falls into an action, but for a change the site refused: that is told the first time', () => {
  const t = tab();
  const tick = (at: number) => (throws(t, at, 'Error: tick'), sends(t, at, 'GET', '/api/poll', 503));
  act(t, T0);
  tick(T0 + 100 + REACH_MS + 1); // no action is at work
  assert.deepEqual(read(t, T0 + 4000), []);
  assert.deepEqual(act(t, T0 + 5000, tick), []);
  // an autosave: what the agent typed is not saved
  sends(t, T0 + 9000, 'PUT', '/api/draft', 500);
  sends(t, T0 + 9500, 'PUT', '/api/draft', 500);
  assert.deepEqual(read(t, T0 + 10_000), [requests(before('PUT /api/draft 500'))]);
  sends(t, T0 + 14_000, 'PUT', '/api/draft', 500);
  assert.deepEqual(read(t, T0 + 15_000), []);
  // the save the agent then asks for is refused too: that is news
  assert.deepEqual(
    act(t, T0 + 16_000, (at) => sends(t, at, 'PUT', '/api/draft', 500)),
    [requests(alsoAlone('PUT /api/draft 500'))],
  );
});

test('a page that asks again by itself after an action’s request failed does not hide that it failed', () => {
  const t = tab();
  let list: any;
  act(t, T0, (at) => (list = sends(t, at, 'GET', '/api/items', null)));
  Object.assign(list, { status: 500, ms: 900 });
  sends(t, T0 + 4000, 'GET', '/api/items', 500); // the page's own second try
  assert.deepEqual(read(t, T0 + 5000), [requests(before('GET /api/items 500'))]);
});

test('a request that fails after the answer to its action is told with the next one, once', () => {
  const t = tab();
  let slow: any;
  let other: any;
  act(t, T0, (at) => ((slow = sends(t, at, 'POST', '/api/save', null)), (other = sends(t, at, 'POST', '/api/mail', null))));
  Object.assign(slow, { status: 500, ms: 5000 }); // before the next action
  assert.deepEqual(
    act(t, T0 + 10_000, (at) => {
      Object.assign(other, { status: 502, ms: 10_050 }); // while it is at work
      sends(t, at, 'POST', '/api/save', 500);
    }),
    [requests(before('POST /api/save 500'), before('POST /api/mail 502'), 'POST /api/save 500')],
  );
  assert.deepEqual(read(t, T0 + 20_000), []);
});

test('what a page does each time it is opened is told once, also what it loads a moment later; a page or a form the site refuses is told each time', () => {
  const t = tab();
  const open = (at: number, during: (at: number) => unknown) => act(t, at, (now) => ((t.openedAt = now), during(now)));
  const ads = (at: number) => (throws(t, at, 'Error: no ads'), sends(t, at, 'GET', '/ads', 404));
  assert.equal(open(T0, ads).length, 2);
  assert.deepEqual(open(T0 + 5000, ads), []);
  assert.deepEqual(act(t, T0 + 10_000, ads).length, 2, 'the open page asked for it again: that is the action’s');
  // lazily: 300 ms after the answer
  for (const [at, told] of [
    [T0 + 20_000, [requests(before('GET /more 404'))]],
    [T0 + 30_000, []],
  ] as [number, string[]][]) {
    assert.deepEqual(
      open(at, () => undefined),
      [],
    );
    sends(t, at + 400, 'GET', '/more', 404);
    assert.deepEqual(read(t, at + 900), told);
  }
  for (const [method, at] of [
    ['GET', T0 + 40_000],
    ['GET', T0 + 50_000],
    ['POST', T0 + 60_000],
    ['POST', T0 + 70_000],
  ] as [string, number][])
    assert.deepEqual(
      open(at, (now) => sends(t, now, method, '/cart', 500, { type: 'Document' })),
      [requests(`${method} /cart 500`)],
    );
});

test('an error another site’s page threw as it was opened does not hide the same words of this one', () => {
  const t = tab();
  const open = (at: number, url: string) => act(t, at, (now) => ((t.url = url), (t.openedAt = now), throws(t, now, 'Script error.')));
  assert.deepEqual(open(T0, 'https://a.com/'), [errors('Script error.')]);
  assert.deepEqual(open(T0 + 5000, 'https://b.org/'), [errors('Script error.')]);
  assert.deepEqual(open(T0 + 10_000, 'https://a.com/next'), []);
});

test('a call that failed after it acted tells nothing; the next answer does, but for a page that did not load, which the failure said, though not the status of an empty one', () => {
  const t = tab();
  const fails = (at: number, during: (at: number) => unknown) => {
    clock(at);
    const answered = called('c');
    acted(t);
    during(at + 1);
    clock(at + 100);
    callFailed(t, at);
    answered();
  };
  fails(
    T0,
    (at) => (sends(t, at, 'GET', '/api/items', 500), sends(t, at, 'POST', '/api/save', null, { error: 'net::ERR_CONNECTION_RESET' })),
  );
  // a page the call opened a moment after it was answered: the failure of the next call is not about it
  sends(t, T0 + 1000, 'GET', '/late', null, { type: 'Document', error: 'net::ERR_CONNECTION_REFUSED' });
  fails(T0 + 5000, (at) => {
    sends(t, at, 'GET', '/', null, { type: 'Document', error: 'net::ERR_CONNECTION_REFUSED' });
    sends(t, at, 'GET', '/old', 410, { type: 'Document', error: 'net::ERR_HTTP_RESPONSE_CODE_FAILURE' });
  });
  assert.deepEqual(read(t, T0 + 6000), [
    requests(
      before('GET /api/items 500'),
      before('POST /api/save net::ERR_CONNECTION_RESET'),
      before('GET /late net::ERR_CONNECTION_REFUSED'),
    )
      .replace('(3)', '(4)')
      .replace(/\.$/, ' (+1 more).'),
  ]);
});

test('what the page did while the user had the tab is theirs and not told; what an action sent just before is', () => {
  for (const mine of ['signin', 'takenOver', 'userTook']) {
    const t: any = tab();
    act(t, T0);
    sends(t, T0 + 300, 'POST', '/api/save', 500);
    t[mine] = mine === 'signin' ? { reason: 'Sign in' } : true;
    assert.deepEqual(read(t, T0 + 500), [requests(before('POST /api/save 500'))], mine);
    sends(t, T0 + 30_000, 'POST', '/session', 401); // a password mistyped
    assert.deepEqual(read(t, T0 + 31_000), [], mine);
    sends(t, T0 + 40_000, 'POST', '/session', 401);
    t[mine] = null; // handed back
    assert.deepEqual(read(t, T0 + 50_000), [], mine);
    assert.deepEqual(
      act(t, T0 + 60_000, (at) => sends(t, at, 'POST', '/session', 401)),
      [requests('POST /session 401')],
      `${mine}: the agent’s own`,
    );
  }
});

test('a tab taken over and handed back between two looks: what came meanwhile is the user’s, also in a window the tab opened; what the agent does on a tab they still have is its own', () => {
  const t: any = tab();
  const popup: any = { ...tab(), root: t };
  act(t, T0);
  t.takenOver = true;
  sends(t, T0 + 200, 'POST', '/session', 401);
  sends(popup, T0 + 200, 'POST', '/session', 401);
  t.takenOver = false;
  assert.deepEqual([...read(t, T0 + 300), ...read(popup, T0 + 300)], []);
  // taken over in an earlier turn: the agent acts on it, then the user goes on
  t.userTook = true;
  assert.deepEqual(
    act(t, T0 + 10_000, (at) => sends(t, at, 'POST', '/save', 500)),
    [requests('POST /save 500')],
  );
  sends(t, T0 + 20_000, 'POST', '/mine', 500);
  assert.deepEqual(read(t, T0 + 20_100), []);
});

test('a window a page opens goes with what was at work there: the action that opened it, the user who had the tab, or the page itself', () => {
  const t: any = tab();
  const opens = () => {
    const popup: any = tab('https://a.com/print');
    openedBy(popup, t);
    return popup;
  };
  // by a click: it broke as it opened, in the same call
  clock(T0);
  const answered = called('c');
  acted(t);
  clock(T0 + 50);
  const printed = opens();
  assert.equal(doing(printed), 'action');
  printed.openedAt = T0 + 60;
  sends(printed, T0 + 70, 'GET', '/lines', 500);
  assert.deepEqual(
    problemLines(printed, T0, () => true),
    [requests('GET /lines 500')],
  );
  answered();
  sends(printed, T0 + 60_000, 'GET', '/poll', 500);
  assert.deepEqual(read(printed, T0 + 60_100), [], 'later it is the page’s own');
  // by the page, long after an action
  assert.equal(doing(opens()), 'page');
  // by the user, who has the tab: theirs also once the tab was handed back, until the agent acts on it
  t.signin = { reason: 'Sign in' };
  const theirs = opens();
  t.signin = null;
  sends(theirs, T0 + 61_000, 'POST', '/session', 401);
  assert.deepEqual(read(theirs, T0 + 61_100), []);
  assert.deepEqual(
    act(theirs, T0 + 62_000, (at) => sends(theirs, at, 'POST', '/session', 401)),
    [requests('POST /session 401')],
  );
  assert.equal(noted(theirs, T0 + 70_000).by, 'page');
});

test('an action is at work until its call is answered, however long that takes, and calls that overlap are answered with the last of them', () => {
  const [t, other] = [tab(), tab()];
  clock(T0);
  const batch = called('c');
  acted(t);
  assert.equal(inOtherHands(t), false, 'the batch itself asks');
  clock(T0 + 50_000);
  const look = called('c'); // a call on the other tab, begun while the batch waits
  throws(t, T0 + 60_000, 'Error: not saved');
  assert.deepEqual([inOtherHands(t), inOtherHands(other)], [true, false]);
  batch();
  assert.equal(inOtherHands(t), false);
  assert.deepEqual(
    read(t, T0 + 60_100),
    [errors('Error: not saved')].map((l) => l.replace('.', ' (from before this call).')),
  );
  look();
  const by = (at: number) => noted(t, at).by;
  assert.deepEqual([by(T0 + 60_100 + REACH_MS), by(T0 + 60_101 + REACH_MS)], ['action', 'page']);
});

test('a turn that ends ends the calls it left, and one of them that is answered late does not end the next turn’s', () => {
  const t = tab();
  const by = (at: number) => noted(t, at).by;
  clock(T0);
  const left = called('c');
  acted(t);
  callsOver('c');
  callsOver('a chat with no call');
  assert.deepEqual([by(T0 + REACH_MS), by(T0 + REACH_MS + 1)], ['action', 'page']);
  const next = called('c');
  acted(t);
  left();
  assert.equal(by(T0 + 60_000), 'action');
  next();
  assert.equal(by(T0 + 70_000), 'page');
});

test('an action with no call under way (another client’s) reaches as far as any', () => {
  const t = tab();
  clock(T0);
  acted(t);
  assert.deepEqual([noted(t, T0 + REACH_MS).by, noted(t, T0 + REACH_MS + 1).by], ['action', 'page']);
});

test('a change the page keeps sending on its own is told as that when it falls into an action, once an answer', () => {
  const t = tab();
  const beat = (at: number) => sends(t, at, 'POST', '/collect', 500);
  act(t, T0);
  beat(T0 + 5000);
  assert.deepEqual(read(t, T0 + 5100), [requests(before('POST /collect 500'))]);
  assert.deepEqual(act(t, T0 + 6000), []);
  beat(T0 + 7000);
  assert.deepEqual(act(t, T0 + 7500, beat), [requests(alsoAlone('POST /collect 500'))]);
});

test('what broke on a page the chat may not read is not told until it may; what the page before it sent is', () => {
  const t = tab();
  const may =
    (...hosts: string[]) =>
    (url: string) =>
      hosts.includes(new URL(url).hostname);
  // a click whose save is refused, and that leads to a site nobody allowed
  const lines = act(
    t,
    T0,
    (at) => {
      throws(t, at, 'Error: not saved');
      sends(t, at, 'POST', '/save', 500);
      const page = t.url;
      t.url = 'https://b.org/';
      sends(t, at + 5, 'GET', '', 404, { url: 'https://b.org/x', page, type: 'Document' });
      sends(t, at + 6, 'PUT', '', 500, { url: 'https://b.org/visit' });
      throws(t, at + 7, 'Error: text of b.org');
    },
    may('a.com'),
  );
  assert.deepEqual(lines, [errors('Error: not saved'), requests('POST a.com/save 500')]);
  assert.deepEqual(read(t, T0 + 4000, may('a.com')), []);
  assert.deepEqual(read(t, T0 + 5000, may('b.org')), [
    errors(before('Error: text of b.org')),
    requests(before('GET /x 404'), before('PUT /visit 500')),
  ]);
});

test('a batch that went on to another site still tells of the save refused before, and of an autosave: with the site they went to', () => {
  const t = tab();
  sends(t, T0 - 5000, 'PUT', '/draft', 500); // what was typed there is not saved
  const lines = act(t, T0, (at) => {
    sends(t, at, 'POST', '/save', 500);
    t.url = 'https://b.org/';
    sends(t, at + 10, 'GET', '', 404, { url: 'https://b.org/x', page: 'https://a.com/', type: 'Document' });
    sends(t, at + 20, 'GET', '', 404, { url: 'https://a.com/pixel' });
  });
  assert.deepEqual(lines, [requests(before('PUT a.com/draft 500'), 'POST a.com/save 500', 'GET /x 404')]);
});

test('an error text or an address of any length costs little, and that once: only its start is looked at', () => {
  const t = tab();
  let reads = 0;
  const long = { toString: () => (reads++, 'ab '.repeat(400_000)) };
  const lines = act(t, T0, (at) => {
    throws(t, at, long as any);
    sends(t, at, 'GET', `/${'x/'.repeat(400_000)}`, 414);
  });
  assert.deepEqual(lines, [
    errors(`${'ab '.repeat(40).slice(0, 119)}… [+3881 chars]`),
    requests(`GET /${'x/'.repeat(39)}… [+${4000 - 'https://a.com'.length - 79} chars] 414`),
  ]);
  act(t, T0 + 5000);
  assert.equal(reads, 1);
});

test('an error text keeps no query, fragment, password or content of an address, however the address is written, and only its first line', () => {
  const key = 'k'.repeat(40);
  for (const [text, kept] of [
    // brackets and quotes belong to the query: a link in prose would end there and leave the rest
    ['GET https://a.com/api?ids[]=5&token=SECRET 500', 'GET https://a.com/api 500'],
    ["'http://[::1]:3000/x?f=(a)&token=SECRET' failed", "'http://[::1]:3000/x failed"],
    ['https://a.com?token=SECRET,https://b.com/?token=SECRET', 'https://a.com'],
    ['GET /api/save?token=SECRET#SECRET failed', 'GET /api/save failed'],
    ['wss://me:SEC@RET@a.com/live closed', 'wss://a.com/live closed'],
    [
      `Failed to load https://cdn.a.com/x/${key}/y.js?token=SECRET#frag with <script>`,
      'Failed to load https://cdn.a.com/x/:id/y.js with  script',
    ],
    ['http://:80/x', 'http://:80/x'],
    // with no slash before it, a query or fragment is one that holds a value
    ['failed to load callback?code=SECRET now', 'failed to load callback now'],
    ['?token=SECRET #access_token=SECRET x;jsessionid=SECRET a=1&key=SECRET end', 'x a=1 end'],
    ['//me:SECRET@a.com/x //SECRET@a.com/x', '//a.com/x //a.com/x'],
    ['no login for me@b.com:SECRET@a.com/x', 'no login for a.com/x'],
    ['no login for me:SEC@RET@a.com/x me:SEC"\'RET@a.com/x', 'no login for a.com/x a.com/x'],
    ['db://me:SEC/RET@a.com/x db://me:5,SEC/RET@a.com/x http://a.com:80/@me/x', 'db://a.com/x db://a.com/x http://a.com:80/@me/x'],
    ['{"u":"http://a.com:80","m":"/@me"}', '{"u":"http://a.com:80","m":"/@me"}'],
    ['save@https://a.com/app.js:4:1 save@db://a.com:x', 'save@https://a.com/app.js:4:1 save@db://a.com:x'],
    ['img data:image/png;base64,SECRET/SEC+RET= broke; data:text/plain,SECRET', 'img data: broke; data:'],
    ['Why? a/b is 1 # 2; data: none', 'Why? a/b is 1 # 2; data: none'],
    ['\n first\u2028SECRET', 'first'],
    ['one\rSECRET', 'one'],
    ['one\u2029SECRET', 'one'],
  ]) {
    const t = tab();
    const [line] = act(t, T0, (at) => throws(t, at, text));
    assert.equal(line, errors(kept));
  }
});
