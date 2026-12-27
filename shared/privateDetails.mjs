// What counts as a private detail while others see the screen (mail, phone, IP address, key, home folder name, account name) and where it stands in a text.

/** Issuers' key prefixes; what follows must look random (randomBody), so a class name such as `sk-loading-spinner` stays. */
const KEY =
  /(?<![A-Za-z0-9])(?:sk-(?:ant-|proj-|svcacct-)?|gh[pousr]_|github_pat_|glpat-|AIza|xox[abprs]-|hf_|npm_|(?:sk|rk)_(?:live|test)_|whsec_|ya29\.|pypi-|SG\.)[A-Za-z0-9_.-]{16,}/g;
/** Whole-shape keys: AWS access key ids and JSON web tokens. */
const SHAPED = /(?<![A-Za-z0-9])(?:(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Za-z])|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,})/g;
const MAIL = /(?<![\w.+-])([\w.+-]+)@(?:[\w-]+\.)+([A-Za-z]{2,})(?![\w-])/g;
const NOT_A_DOMAIN = /^(?:png|jpe?g|gif|svg|webp|avif|css|js|ts)$/i;
const PHONES = [
  // with a country code: + and 8 to 15 digits
  /(?<![\w+.-])\+\d{1,3}(?:[ .-]?\(\d{1,4}\))?(?:[ .-]?\d){6,13}(?![\w-]|\.\d)/g,
  // North American, written with separators
  /(?<![\w+.-])(?:\([2-9]\d\d\) ?|[2-9]\d\d([ .-]))[2-9]\d\d(?:-|\1)\d{4}(?![\w-]|\.\d)/g,
  // Chinese mobile, written with separators
  /(?<![\w+.-])1[3-9]\d([ -])\d{4}\1\d{4}(?![\w-]|\.\d)/g,
];
const IPV4 = /(?<![\w.]|version |Version )(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\w|\.\d)/g;
const IPV6 = /(?<![\w:.])(?=[0-9A-Fa-f]{0,4}:[0-9A-Fa-f]{0,4}:)[0-9A-Fa-f:]{3,39}(?![\w:]|\.\d)/g;
/** The name in /Users/name, /home/name and C:\Users\name (a Windows name may hold spaces when more of the path follows). */
const HOME = [
  /(?<=(?<![\w.])\/(?:Users|home)\/)[^/\\\s'"`:;,<>|*?$()[\]{}]+/g,
  /(?<=[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/))(?:[^\\/:*?"<>|\r\n]+(?=[\\/])|[^\\/\s:*?"<>|'`]+)/g,
];
const NOT_A_HOME = /^(?:Shared|Public|Default|\.+|\u2026)$/;

/** Whether a key's body reads as generated: a run of 10 or more letters and digits that mixes two of lower, upper and digit. */
function randomBody(body) {
  return body.split(/[^A-Za-z0-9]/).some((run) => run.length >= 10 && [/[a-z]/, /[A-Z]/, /\d/].filter((k) => k.test(run)).length > 1);
}

function isIpv6(s) {
  const parts = s.split('::');
  if (parts.length > 2) return false;
  const groups = parts.flatMap((p) => (p ? p.split(':') : []));
  if (groups.some((g) => !g || g.length > 4)) return false;
  // loopback and the unspecified address hide nothing; `a::b` without a digit reads as code
  if (parts.length === 1) return groups.length === 8;
  return groups.length >= 2 && groups.length < 8 && /\d/.test(s);
}

/** Words that are nobody's name, though an address or a computer's login may be spelled so: hiding them would grey ordinary text. */
const GENERIC = new Set(
  `account accounts admin administrator agent api app apps billing bot build claude client code codex contact data default demo dev developer docker
  git guest hello help home info mail main marketing me mopilot my no-reply node noreply office ops owner personal pi postmaster public root run
  runner sales security server service shared staff support system team test tester ubuntu user users vagrant web webmaster work
  \u7528\u6237 \u7ba1\u7406\u5458`.split(/\s+/),
);

/**
 * Whether a signed-in account's name is one to hide: not a common word, and long enough not to stand everywhere
 * (two characters already name a person in Chinese or Japanese, three in Latin letters).
 * @param {string} name
 */
export function isAccountName(name) {
  return !GENERIC.has(name.toLowerCase()) && name.length >= (/^[ -~]*$/.test(name) ? 3 : 2);
}

const trimmed = (s) => s.replace(/[.]+$/, '');

function* hits(text, names) {
  for (const m of text.matchAll(KEY)) {
    const body = m[0].replace(/^(?:sk-(?:ant-|proj-|svcacct-)?|[a-z]+_(?:pat_|live_|test_)?|[A-Za-z0-9]+[-.])/, '');
    if (randomBody(body)) yield [m.index, m.index + trimmed(m[0]).length];
  }
  for (const m of text.matchAll(SHAPED)) yield [m.index, m.index + m[0].length];
  for (const m of text.matchAll(MAIL)) if (m[1] !== 'git' && !NOT_A_DOMAIN.test(m[2])) yield [m.index, m.index + m[0].length];
  for (const re of PHONES)
    for (const m of text.matchAll(re)) {
      const digits = m[0].replace(/\D/g, '').length;
      // a bare +number is a phone only when it is long enough to be one: `+12345678` is often a line count
      if (digits >= 8 && digits <= 15 && (digits >= 10 || /[ .()-]/.test(m[0]))) yield [m.index, m.index + m[0].length];
    }
  for (const m of text.matchAll(IPV4)) if (!m[0].startsWith('127.') && m[0] !== '0.0.0.0') yield [m.index, m.index + m[0].length];
  for (const m of text.matchAll(IPV6)) if (isIpv6(m[0])) yield [m.index, m.index + m[0].length];
  for (const re of HOME)
    for (const m of text.matchAll(re)) {
      const name = trimmed(m[0]);
      if (name && !NOT_A_HOME.test(name)) yield [m.index, m.index + name.length];
    }
  const lower = names.length ? text.toLowerCase() : '';
  for (const name of names) {
    const needle = name.toLowerCase();
    if (!isAccountName(name)) continue;
    for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, at + needle.length)) {
      const end = at + needle.length;
      // a whole word: an account named "ann" does not grey "announce"
      if (!/[a-z0-9]/.test(lower[at - 1] ?? '') && !/[a-z0-9]/.test(lower[end] ?? '')) yield [at, end];
    }
  }
}

/**
 * The private parts of `text` as [start, end) pairs, in order and not overlapping.
 * `names` are the signed-in accounts' names. `cuts` are where the parts of a joined text start: each part is read alone
 * too, so a value beside another element's words ("ann" then "Claude Max") is not read as one longer word.
 * @param {string} text
 * @param {readonly string[]} [names]
 * @param {readonly number[]} [cuts]
 */
export function findPrivate(text, names = [], cuts = []) {
  /** @type {[number, number][]} */
  const out = [];
  const all = [...hits(text, names)];
  cuts.forEach((from, i) => {
    for (const [start, end] of hits(text.slice(from, cuts[i + 1]), names)) all.push([from + start, from + end]);
  });
  for (const [start, end] of all.sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

export const MASK = '\u2022\u2022\u2022\u2022\u2022\u2022';

/**
 * `text` with every private part written as dots, for what no highlight reaches: tooltips and system notifications.
 * @param {string} text
 * @param {readonly string[]} [names]
 */
export function maskPrivate(text, names = []) {
  let out = '';
  let from = 0;
  for (const [start, end] of findPrivate(text, names)) {
    out += text.slice(from, start) + MASK;
    from = end;
  }
  return out + text.slice(from);
}
