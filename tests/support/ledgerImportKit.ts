// The kit of the usage import's tests: made-up Claude Code transcripts, a LedgerImport over a folder of its own, and counts of
// what is read and written.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const { LedgerImport, ImportUnreadable } = require('../../electron/ledger/backfill.cjs');
export const { RequestLedger, dayOf } = require('../../electron/ledger/store.cjs');
export const { writeDurable } = require('../../electron/ledger/rollup.cjs');

export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-speed-'));
export const on = () => true;
export const none = () => ({ keys: new Set<string>(), spans: new Map() });
export const ALL = { from: '0000-00-00', to: '9999-99-99', oldest: '0000-00-00' };
export const T0 = new Date(2026, 10, 22, 10, 0, 0).getTime();
export const DAY = 86_400_000;
export const iso = (ms: number) => new Date(ms).toISOString();

export const rec = (id: string, t: string, o: { session?: string; out?: number; in?: number } = {}) =>
  `${JSON.stringify({
    type: 'assistant',
    timestamp: t,
    sessionId: o.session ?? 's1',
    message: { id, model: 'claude-opus-4-8', usage: { input_tokens: o.in ?? 10, output_tokens: o.out ?? 1 } },
  })}\n`;

export const roots = (claude: string) => ({ claude, codex: [path.join(claude, 'no-codex-home')] });
export const fresh = (dir: string, o: object = {}) => new LedgerImport({ dir: () => dir, dayOf, pause: async () => {}, ...o });
export const total = (rows: { requests: number }[]) => rows.reduce((n, r) => n + r.requests, 0);

/** Every stored transcript, over all pieces. */
export function storedFiles(dir: string): Record<string, any> {
  const folder = path.join(dir, 'imported');
  const pieces = fs.readdirSync(folder).filter((n) => n !== 'manifest.json');
  return Object.assign({}, ...pieces.map((n) => JSON.parse(fs.readFileSync(path.join(folder, n), 'utf8')).files));
}

/** `files` transcripts of `each` requests, a day apart from each other. */
export function transcripts(root: string, files: number, each: number) {
  return Array.from({ length: files }, (_, f) => {
    const file = path.join(root, `t${f}.jsonl`);
    fs.writeFileSync(file, Array.from({ length: each }, (_, i) => rec(`m${f}-${i}`, iso(T0 - f * DAY + i), { session: `s${f}` })).join(''));
    return file;
  });
}

/** The fs promises an import is given, counting the size of every file it reads. */
export function counted() {
  const reads: number[] = [];
  const fsp = {
    ...fs.promises,
    readFile: async (file: string, enc: BufferEncoding) => {
      const text = await fs.promises.readFile(file, enc);
      reads.push(text.length);
      return text;
    },
  };
  return { fsp, reads };
}

/** A writer that records what it wrote. */
export function writes() {
  const done: string[] = [];
  const write = async (file: string, text: string) => {
    done.push(file);
    await writeDurable(file, text);
  };
  return { done, write };
}
