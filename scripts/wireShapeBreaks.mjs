// What answers a break of the wire shape (scripts/wire-shape.mjs, docs/compatibility.md#the-wire-shape-snapshot): the floors of the sides it breaks, and the note every break leaves, checked against what main last recorded.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { belowFloor } from '../shared/compat.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Where each client's requests are written: what the phone ships, and what the Mac app does. */
const SENDERS = {
  mac: { dirs: ['electron'], match: /\.(cjs|mjs)$/ },
  phone: { dirs: ['mobile/src', 'shared/remote'], match: /(^mobile\/src\/.*\.(ts|tsx)$)|(^shared\/remote\/phone[^/]*\.mjs$)/ },
};

/** Which clients name `method` in their sources. @param {Record<'mac' | 'phone', string>} [sources] */
export function sendersOf(sources = clientSources()) {
  return (/** @type {string} */ method) => {
    const named = new RegExp(`['"\`]${method.replaceAll('.', '\\.')}['"\`]`);
    return { mac: named.test(sources.mac), phone: named.test(sources.phone) };
  };
}

/** Each client's sources as one text. */
export function clientSources() {
  const text = (/** @type {keyof typeof SENDERS} */ side) =>
    SENDERS[side].dirs
      .flatMap((dir) => readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' }).map((f) => path.posix.join(dir, f)))
      .filter((f) => SENDERS[side].match.test(f) && !f.includes('node_modules/'))
      .map((f) => readFileSync(path.join(ROOT, f), 'utf8'))
      .join('\n');
  return { mac: text('mac'), phone: text('phone') };
}

/**
 * The floors (`pair.side`) a break asks to be raised: those of the side that sends what broke. Only the phone sends the Mac's
 * remote requests. A Host request is asked of each client that names its method, and of both when the break names none or
 * no client does.
 * @param {string} line a breaking line of shapeDiff @param {(method: string) => { mac: boolean, phone: boolean }} senders
 */
export function floorsNeeded(line, senders) {
  if (line.startsWith('remote:')) return ['phoneMac.phone'];
  const method = /^host: (?:removed method (\S+)$|(\S+) (?:no longer reads|now requires) )/.exec(line);
  const by = method ? senders(method[1] ?? method[2]) : { mac: true, phone: true };
  return [...(by.mac || !by.phone ? ['macHost.mac'] : []), ...(by.phone || !by.mac ? ['phoneHost.phone'] : [])];
}

/** Whether every floor named went up between two recorded floor files. @param {string[]} floors @param {string} before @param {string} after */
export function allRaised(floors, before, after) {
  if (!before) return false;
  const [was, is] = [JSON.parse(before), JSON.parse(after)];
  return floors.every((floor) => {
    const [pair, side] = floor.split('.');
    return belowFloor(was[pair]?.[side] ?? '0.0.0', is[pair]?.[side]);
  });
}

/** The text of every note beside the snapshot in `dir`. @param {string} dir */
export function notesIn(dir) {
  const notes = path.join(dir, 'notes');
  return existsSync(notes)
    ? readdirSync(notes)
        .map((f) => readFileSync(path.join(notes, f), 'utf8'))
        .join('\n')
    : '';
}

/** The breaks no note lists. @param {string[]} breaking @param {string} notes */
export const unnoted = (breaking, notes) => {
  const listed = new Set(notes.split('\n'));
  return breaking.filter((b) => !listed.has(`- ${b}`));
};

const git = (/** @type {string[]} */ args) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 });

/**
 * The snapshot files as they were where this branch left main, by channel; null when this checkout has no such history (main's
 * own runs are shallow: there a break has already been checked on its pull request). A channel main had not recorded is left out.
 * @param {string[]} channels @param {(args: string[]) => string} [run]
 */
export function recordedAtMain(channels, run = git) {
  let base;
  try {
    base = run(['merge-base', 'HEAD', 'origin/main']).trim();
  } catch {
    return null;
  }
  return Object.fromEntries(
    channels.flatMap((channel) => {
      try {
        return [[channel, run(['show', `${base}:tests/fixtures/wire-shape/${channel}.json`])]];
      } catch {
        return [];
      }
    }),
  );
}
