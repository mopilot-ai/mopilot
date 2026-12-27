// A folder of made-up Claude Code transcripts and the real SDK over it, counting what it is asked: the kit of the kept
// session rows' tests.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
export const config = fs.mkdtempSync(path.join(os.tmpdir(), 'session-rows-'));
process.env.CLAUDE_CONFIG_DIR = config;
process.on('exit', () => fs.rmSync(config, { recursive: true, force: true }));
export const sdk = await import('@anthropic-ai/claude-agent-sdk');
export const { createSessionRows, rowCache, sdkVersion, MOST_ASKED } = require('../../electron/harness/claude/sessionRows.cjs');
export const { createSessionList } = require('../../electron/harness/claude/sessionList.cjs');
export const { createTranscripts, findSessionCwd } = require('../../electron/harness/claude/transcripts.cjs');
export const { appWriter } = require('../../electron/platform/statCache.cjs');
export const { redactor } = require('../../shared/secretRedact.cjs');

export const root = path.join(config, 'projects');
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const line = (i: number, o: any = {}) =>
  `${JSON.stringify({
    parentUuid: null,
    isSidechain: false,
    type: 'user',
    message: { role: 'user', content: o.text ?? `prompt ${i}` },
    uuid: id(900000 + i),
    sessionId: id(i),
    timestamp: '2026-01-01T00:00:00.000Z',
    ...(o.cwd === null ? {} : { cwd: o.cwd ?? '/w/a' }),
    ...o.extra,
  })}\n`;
export const at = (folder: string, i: number) => path.join(root, folder, `${id(i)}.jsonl`);
let clock = 1_767_000_000;
export function put(folder: string, i: number, text = line(i), time = clock++) {
  fs.mkdirSync(path.join(root, folder), { recursive: true });
  fs.writeFileSync(at(folder, i), text);
  fs.utimesSync(at(folder, i), time, time);
}
export const continuedTo = (from: number, to: number) =>
  `${JSON.stringify({ type: 'continued-in', continuedInSessionId: id(to), sessionId: id(from) })}\n`;
export const reset = () => fs.rmSync(root, { recursive: true, force: true });

/** The real SDK, counting what it is asked. */
export function counted() {
  const count = { full: 0, one: 0 };
  return {
    count,
    listSessions: (o?: any) => (count.full++, sdk.listSessions(o)),
    getSessionInfo: (i: string, o: any) => (count.one++, sdk.getSessionInfo(i, o)),
  };
}
export const EVERY = { limit: Number.MAX_SAFE_INTEGER, offset: 0 };
export const fields = (rows: any[]) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)));

export function lister(o: any = {}) {
  const s = counted();
  const rows = createSessionRows(o);
  const list = () => rows.all(s, () => s.listSessions(EVERY));
  /** A pass, held to the SDK's own listing of the same files. */
  const same = async (label: string) => {
    const mine = await list();
    assert.deepEqual(fields(mine), fields(await sdk.listSessions(EVERY)), label);
    return mine;
  };
  return { s, rows, list, same };
}
export const of = (rows: any[], i: number) => rows.find((r) => r.sessionId === id(i));
