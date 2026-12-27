// Replaces saved secrets' values, and the forms a tool is likely to print them in, with the name and dots, in whatever a
// process draws, stores or sends, and puts them back where such a text is written to a file. One registry per process; the
// secret vault fills it.
'use strict';
const { canHide } = require('./secretShape.mjs');

const DOT = '•';
const DOTS = DOT.repeat(6);
/** The end of a value at the start of a cut text is told from ordinary words from this length on. */
const MIN_REST = 4;
/** The columns base64 tools break their lines at: openssl and PEM, and Linux's `base64`. */
const BASE64_COLUMNS = [64, 76];
/** A PEM's `-----BEGIN …-----` and `-----END …-----`: words anyone may read. */
const PEM_MARK = /^-----[^-]*-----$/;
/** The label at the end of what stands before the dots. */
const LABEL_END = /([A-Za-z0-9_]{1,64})((?: \((?:\d{1,6}|line \d{1,6}|shell|JSON|URL|base64)\))*) $/;
/** Longer than any label. */
const LABEL_UNITS = 160;
/** A line of a diff that git writes to a file. */
const CHANGED = /^[+-]/;
/** The lines of a diff that name a file, before its first hunk: the app opens and undoes by them. */
const NAMES_FILE =
  /^((?:diff --git .*|Index: .*\n=+)(?:\n(?:index |--- |\+\+\+ |rename |copy |(?:dis)?similarity |(?:old|new|deleted)(?: file)? mode ).*)*)$/m;
/** How many of those with a value are remembered. */
const MOST_CHANGED = 5000;

/** A field the app works with: it runs in a chat's folder, opens a file, looks up a chat. With dots in it, it would name nothing. */
const APP_FIELD =
  /(?:^|_)(?:id|type|kind|model|branch|cwd|path|file|dir|folder|project|root)s?$|(?:Id|Type|Kind|Model|Branch|Cwd|Path|File|Dir|Folder|Root)s?$/;
/** What an agent gave a tool, or got back, whatever its fields are called. */
const AGENTS_FIELD = /^(?:args|arguments|input|rawInput|rawOutput|structuredContent|tool_use_result|toolUseResult|updatedInput)$/;
/** Fields of a tool's arguments or result that name a file by what they are called. */
const FILE_FIELD = /^(?:file_path|filePath|notebook_path)$/;
/** A harness's own tools on files, by Claude Code's name or by an ACP call's kind: their `path` is one too. Any other tool's may be an address. */
const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Grep', 'Glob', 'LS']);
const FILE_KINDS = new Set(['read', 'edit', 'delete', 'move', 'search']);
/** A key of an object that a protocol or a program named: letters and _ alone. A question or a value as a key is not one. */
const PLAIN_KEY = /^[A-Za-z_]+$/;

/** @typedef {'' | 'person' | 'agent' | 'file call'} Whose whose words an object holds: a message of the person's, all an agent's (of a file tool's call), or a protocol's fields */

const isAgents = (/** @type {Whose} */ whose) => whose === 'agent' || whose === 'file call';
/** Whether `v` is a call of a harness's own tool on files. */
const onFiles = (/** @type {any} */ v) => FILE_TOOLS.has(v.name ?? v.toolName) || FILE_KINDS.has(v.kind);

/**
 * Whose words `v` holds, standing in an object of `whose`. The person's messages, in each harness's shape, stay as they wrote
 * them; a tool's result, which Claude Code also sends as a user's message, and what an agent asks its sub-agent are an agent's.
 * @param {any} v @param {Whose} whose @returns {Whose}
 */
function whoseIs(v, whose) {
  if (isAgents(whose)) return whose;
  if (v.type === 'tool_result' || v.parent_tool_use_id || v.isMeta || v.isSynthetic) return 'agent';
  if (v.type === 'user' && v.origin && v.origin.kind !== 'human') return 'agent';
  return v.type === 'userMessage' || v.role === 'user' || v.sessionUpdate === 'user_message_chunk' ? 'person' : whose;
}

const inJson = (/** @type {string} */ text) => JSON.stringify(text).slice(1, -1);

/**
 * The ways a value is likely to come out again, each with what its label adds to the name; none for a value that can't be
 * told from ordinary text. Every kind but base64 is one text, so its label can be turned back. The spellings of base64 (with a
 * last newline or without, padded, URL-safe, broken into lines) share a label: that one is never turned back.
 * @param {string} value
 * @returns {Map<string, string>} form -> kind
 */
function formsOf(value) {
  /** @type {Map<string, string>} */
  const forms = new Map();
  // what prints a file often drops its last newline
  const text = value.replace(/[\r\n]+$/, '');
  if (!canHide(text)) return forms;
  const add = (/** @type {string} */ form, /** @type {string} */ kind) => {
    if (canHide(form) && !forms.has(form)) forms.set(form, kind);
  };
  add(text, '');
  const lines = text.split(/\r?\n/);
  // a diff, a numbered listing or an indented block shows a value of several lines line by line
  if (lines.length > 1) for (const [i, line] of lines.entries()) if (!PEM_MARK.test(line.trim())) add(line.trim(), ` (line ${i + 1})`);
  add(text.replaceAll("'", "'\\''"), ' (shell)');
  add(inJson(text), ' (JSON)');
  add(encodeURIComponent(text), ' (URL)');
  const base64 = (/** @type {string} */ form) => {
    add(form, ' (base64)');
    add(form.replace(/=+$/, ''), ' (base64)');
  };
  // a file read into a pipe often gains a newline before it is encoded
  for (const read of [text, `${text}\n`]) {
    const encoded = Buffer.from(read, 'utf8').toString('base64');
    base64(encoded);
    base64(encoded.replaceAll('+', '-').replaceAll('/', '_'));
    for (const columns of BASE64_COLUMNS) for (let at = 0; at < encoded.length; at += columns) base64(encoded.slice(at, at + columns));
  }
  return forms;
}

/** A label as it is shown. */
const shownAs = (/** @type {string} */ label) => `${label} ${DOTS}`;

function createRedactor() {
  /** @type {Map<string, string>} form -> the label that stands in its place */
  const known = new Map();
  /** @type {[string, string, string][]} form, label, the form inside JSON; longest first, so a form inside a longer one never cuts it */
  let ordered = [];
  /** @type {string[]} what a stream must not cut: the forms, and each label that holds one (`db_password1` for `password1`) */
  let whole = [];
  /** @type {Map<string, Set<string>>} label -> the forms it stands for */
  const stands = new Map();
  /** @type {Map<string, Map<string, number>>} name -> each value it held -> its number */
  const numbers = new Map();
  /** @type {Map<string, number>} name -> the highest number a value of it had, in this run or an earlier one */
  const top = new Map();
  /** @type {Set<string>} */
  const changed = new Set();
  /** @type {Set<() => void>} told of each value taken in */
  const listeners = new Set();
  /** @type {Map<string, string>} stream key -> the end of its text held back, as it came, because it may begin a value */
  const held = new Map();

  /** @typedef {((label: string, form: string) => void) | null} Note hears which label took which form's place */

  /** The label whose dots begin at `at` in `s` ('' for none) and where it starts, looking no further back than `from`. */
  const labelAt = (/** @type {string} */ s, /** @type {number} */ from, /** @type {number} */ at) => {
    const [, word = '', kind] = LABEL_END.exec(s.slice(Math.max(from, at - LABEL_UNITS), at)) ?? [];
    // the text may run into the name: the longest name that ends it
    const name = [...word].map((_c, i) => word.slice(i)).find((end) => top.has(end));
    if (name === undefined) return { label: '', start: at };
    const start = at - 1 - kind.length - name.length;
    // a dot before it keeps the two apart (apart, below)
    return { label: name + kind, start: start > from && s[start - 1] === DOT ? start - 1 : start };
  };
  /** @typedef {{ label: string, shown: string }} Label */
  /** `s` in turns: a text (which may be empty), a label that stands in it, a text, and so on. */
  const inTurns = (/** @type {string} */ s) => {
    /** @type {(string | Label)[]} */
    const out = [];
    let from = 0;
    for (let at = s.indexOf(DOTS); at !== -1; ) {
      const { label, start } = labelAt(s, from, at);
      if (label) {
        out.push(s.slice(from, start), { label, shown: s.slice(start, at + DOTS.length) });
        from = at + DOTS.length;
      }
      at = s.indexOf(DOTS, label ? from : at + 1);
    }
    return [...out, s.slice(from)];
  };
  /** A label as it goes behind `before`: with a dot between them where the two would read as another name, or as another number of dots. */
  const apart = (/** @type {string} */ before, /** @type {string} */ label) => {
    const both = before + label;
    return shownAs(before.endsWith(DOT) || labelAt(`${both} `, 0, both.length + 1).label !== label ? DOT + label : label);
  };

  /** `s` with each form replaced; `note` hears which stood in it. A label in it stays as it is, so covering twice changes nothing. */
  const swap = (/** @type {string} */ s, /** @type {Note} */ note) => {
    const here = ordered.filter(([form]) => s.includes(form));
    if (!here.length) return s;
    /** @type {(string | Label)[]} */
    let parts = inTurns(s);
    for (const [form, label] of here)
      parts = parts.flatMap((part) => {
        if (typeof part !== 'string') return [part];
        const between = part.split(form);
        if (between.length > 1) note?.(label, form);
        return between.flatMap((x, i) => (i ? [{ label, shown: '' }, x] : [x]));
      });
    /** @type {string[]} */
    const out = [];
    let before = '';
    for (const part of parts) {
      const next = typeof part === 'string' ? part : part.shown || apart(before, part.label);
      out.push(next);
      before = (before + next).slice(-LABEL_UNITS);
    }
    return out.join('');
  };
  const replace = (/** @type {string} */ s, /** @type {Note} */ note) =>
    s
      .split(NAMES_FILE)
      .map((part, i) => {
        // every second part is lines that name a file
        const out = i % 2 ? part : swap(part, note);
        if (out !== part) remember(part);
        return out;
      })
      .join('');
  const text = (/** @type {string} */ s) => replace(s, null);
  /** A diff's changed lines in which a value stood, as they are shown from now on; the oldest go first. */
  const remember = (/** @type {string} */ s) => {
    for (const line of s.split('\n')) {
      // a line that has dots of its own could name another secret in words
      if (!CHANGED.test(line) || line.includes(DOTS)) continue;
      const shown = swap(line, null);
      if (shown === line) continue;
      changed.add(shown);
      if (changed.size > MOST_CHANGED) changed.delete(/** @type {string} */ (changed.values().next().value));
    }
  };

  /** Where the end of `s` begins that may be the start of a form, looking from `from` on; its length when none does. */
  const opening = (/** @type {string} */ s, /** @type {number} */ from) => {
    let at = s.length;
    for (const form of whole)
      for (let i = Math.max(from, s.length - form.length + 1); i < at; i++) if (s[i] === form[0] && form.startsWith(s.slice(i))) at = i;
    return at;
  };

  /** `at`, or the end of a whole form that runs over it. */
  const pastForm = (/** @type {string} */ s, /** @type {number} */ at) => {
    let end = at;
    for (const form of whole) {
      const i = s.indexOf(form, Math.max(0, at - form.length + 1));
      if (i !== -1 && i < at) end = Math.max(end, i + form.length);
    }
    return end;
  };

  /**
   * A deep copy of `v` with `f` over every string, and every key, that is text and not the person's or a field the app works
   * with; `v` itself when nothing changed.
   */
  const walk = (/** @type {any} */ v, /** @type {(s: string) => string} */ f, /** @type {Whose} */ whose, field = false) => {
    if (typeof v === 'string') return field || whose === 'person' ? v : f(v);
    if (!v || typeof v !== 'object') return v;
    if (ArrayBuffer.isView(v) || v instanceof Date || v instanceof Map || v instanceof Set) return v;
    const its = whoseIs(v, whose);
    let changed = false;
    const entries = Object.keys(v).map((key) => {
      const inside = !AGENTS_FIELD.test(key) ? its : onFiles(v) ? 'file call' : 'agent';
      // a chat's first message stands beside its folder
      const works = isAgents(inside)
        ? FILE_FIELD.test(key) || (inside === 'file call' && key === 'path')
        : APP_FIELD.test(key) || key === 'firstPrompt' || (key === 'preview' && 'cwd' in v);
      // a list of changes goes by the files' paths
      const plain = PLAIN_KEY.test(key) || (!isAgents(its) && /[\\/]/.test(key));
      const name = walk(key, f, its, plain);
      const next = walk(v[key], f, inside, Array.isArray(v) ? field : works);
      if (name !== key || next !== v[key]) changed = true;
      return [name, next];
    });
    if (!changed) return v;
    return Array.isArray(v) ? entries.map(([, next]) => next) : Object.fromEntries(entries);
  };
  const redact = (/** @type {any} */ v, /** @type {Whose} */ whose, /** @type {Note} */ note) =>
    ordered.length ? walk(v, (s) => replace(s, note), whose) : v;

  /** `s` with the labels `formOf` has a form for turned back; `lost` hears the others that are a secret's. */
  const turnBack = (
    /** @type {string} */ s,
    /** @type {(label: string) => string | undefined} */ formOf,
    /** @type {(label: string) => void} */ lost,
  ) =>
    inTurns(s)
      .map((part) => {
        if (typeof part === 'string') return part;
        const form = formOf(part.label);
        if (form === undefined) lost(part.label);
        return form ?? part.shown;
      })
      .join('');
  const only = (/** @type {Set<string> | undefined} */ forms) => (forms?.size === 1 ? [...forms][0] : undefined);

  /**
   * An answer to something a card showed with dots: what stood in the question gets its value back, in the whole answer. A
   * label the question did not hold stays: it is a person's text.
   * @param {any} asked what was asked, shaped as the answer repeats it
   * @param {any} answer
   */
  const restore = (asked, answer) => {
    /** @type {Map<string, Set<string>>} label -> the forms it took the place of */
    const stood = new Map();
    const shown = redact(asked, '', (label, form) => void stood.set(label, (stood.get(label) ?? new Set()).add(form)));
    if (!stood.size) return answer;
    const back = (/** @type {string} */ s) =>
      turnBack(
        s,
        (label) => only(stood.get(label)),
        () => {
          /* stays */
        },
      );
    // a part repeated as it was shown is what was asked, whatever its labels stand for
    const same = (/** @type {any} */ v, /** @type {any} */ was, /** @type {any} */ seen) => {
      if (v === seen) return was;
      if (typeof v === 'string') return back(v);
      if (!v || typeof v !== 'object') return v;
      if (Array.isArray(v)) return v.map((x, i) => same(x, was?.[i], seen?.[i]));
      return Object.fromEntries(Object.keys(v).map((key) => [back(key), same(v[key], was?.[back(key)], seen?.[key])]));
    };
    return same(answer, asked, shown);
  };
  /**
   * `v` with every value in it replaced, but in what the person wrote and in the fields the app works with. `whose` is 'agent' for
   * what holds no message of the person's, such as a sub-agent's chat.
   * @template T @param {T} v @param {Whose} [whose] @returns {T}
   */
  const value = (v, whose = '') => redact(v, whose, null);

  return {
    restore,
    /**
     * Takes in a value. Two values one name held have two labels, `NAME` and `NAME (2)`, told apart by a number that is never
     * given again: a text stored with a label must not get another value back. The vault keeps the numbers between runs.
     * @param {string} name
     * @param {string} value
     * @param {number} [stored] the number it was saved with
     * @returns {number} its number
     */
    add(name, value, stored) {
      const values = numbers.get(name) ?? new Map();
      const number = stored ?? values.get(value) ?? (top.get(name) ?? 0) + 1;
      numbers.set(name, values.set(value, number));
      this.reserve(name, number);
      for (const [form, kind] of formsOf(value)) {
        const label = `${name}${number > 1 ? ` (${number})` : ''}${kind}`;
        known.set(form, label);
        stands.set(label, (stands.get(label) ?? new Set()).add(form));
      }
      ordered = [...known]
        .map(([form, label]) => /** @type {[string, string, string]} */ ([form, label, inJson(form)]))
        .sort((a, b) => b[0].length - a[0].length);
      const forms = ordered.map(([form]) => form);
      whole = [...forms, ...[...stands.keys()].filter((label) => forms.some((form) => label.includes(form))).map(shownAs)];
      for (const listener of listeners) listener();
      return number;
    },
    /** `listener` runs, at once, each time a value is taken in: what was stored before it may hold it. */
    onAdd: (/** @type {() => void} */ listener) => void listeners.add(listener),
    /** `name` had values up to `number` before: their labels are known as a secret's, and their numbers are taken. */
    reserve(/** @type {string} */ name, /** @type {number} */ number) {
      top.set(name, Math.max(top.get(name) ?? 0, number));
    },
    text,
    /** Whether a value stands in `s`, also in a line `text` leaves alone because it names a file of a diff. */
    holds: (/** @type {string} */ s) => ordered.some(([form]) => s.includes(form)),
    /** Whether `s`, which may have been cut short, ends in the start of a value. */
    endsOpen: (/** @type {string} */ s) => s.length - opening(s, 0) >= MIN_REST,
    value,
    /** A page of JSON a window reads as it is: handed on unparsed when it holds no value. */
    json: (/** @type {Buffer} */ page) =>
      ordered.some(([, , form]) => page.includes(form)) ? Buffer.from(JSON.stringify(value(JSON.parse(String(page))))) : page,
    /** The end of a longer text, which may begin inside a value: the rest of that value goes too. */
    tail(/** @type {string} */ s) {
      // a cut inside a character reads as U+FFFD
      const at = s.length - s.replace(/^\uFFFD+/, '').length;
      const cut = s.slice(at);
      let rest = MIN_REST - 1;
      let label = '';
      for (const [form, its] of ordered)
        for (let n = Math.min(form.length - 1, cut.length); n > rest; n--)
          if (form.endsWith(cut.slice(0, n))) {
            rest = n;
            label = its;
          }
      return label ? s.slice(0, at) + shownAs(label) + text(cut.slice(pastForm(cut, rest))) : text(s);
    },
    /**
     * A line about to be written to a file, with its labels turned back where `may` lets a form out (a label is only words: an
     * agent can write another chat's), and the labels of a secret that stay, for the caller to refuse. A value of several lines
     * is one of those: it would break the line it stands in.
     * @param {string} line
     * @param {(form: string) => boolean} may
     * @returns {{ text: string, lost: string[] }}
     */
    reveal(line, may) {
      /** @type {string[]} */
      const lost = [];
      const formOf = (/** @type {string} */ label) => {
        const form = only(stands.get(label));
        return form !== undefined && !form.includes('\n') && may(form) ? form : undefined;
      };
      return { text: turnBack(line, formOf, (label) => void lost.push(label)), lost };
    },
    /** Whether `line`, a changed line of a diff, is what a real one that held a value became in this run. */
    wasShown: (/** @type {string} */ line) => changed.has(line),
    /** One chunk of a text that arrives in pieces: a value split across pieces is held back until it is whole or isn't one. */
    stream(/** @type {string} */ key, /** @type {string} */ chunk) {
      if (!ordered.length) return chunk;
      const all = (held.get(key) ?? '') + chunk;
      let cut = opening(all, 0);
      // what a whole value holds begins no other
      for (let end = pastForm(all, cut); end > cut; end = pastForm(all, cut)) cut = opening(all, end);
      if (cut < all.length) held.set(key, all.slice(cut));
      else held.delete(key);
      return text(all.slice(0, cut));
    },
    /** Whether stream `key` has text held back. */
    holding: (/** @type {string} */ key) => held.has(key),
    /** The stream ended: what was held back and never became more. */
    flush(/** @type {string} */ key) {
      const rest = text(held.get(key) ?? '');
      held.delete(key);
      return rest;
    },
  };
}

module.exports = { DOTS, formsOf, createRedactor, redactor: createRedactor() };
