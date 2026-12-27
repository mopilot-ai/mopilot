// Codex's state in a word from the store's connection fields: the one rule codexStatus (select.ts) and the default
// harness's fallback reason (store/chats.ts) both read, so a note and the Harnesses page never disagree (#1872).
import { codexNotInstalled } from '../../shared/codexStart.mjs';
import { codexIncompatible } from './codexCompat';
import type { HarnessStatus } from './types';

export interface CodexConn {
  conn: 'idle' | 'connecting' | 'ready' | 'error';
  connError: string | null;
  requiresAuth: boolean;
  codexCompat: Parameters<typeof codexIncompatible>[0];
}

/** Detecting, missing (codexNotInstalled), error (incl. an incompatible version) or signed out; else null. */
export function codexState(s: CodexConn): Extract<HarnessStatus['state'], 'detecting' | 'missing' | 'error' | 'signin'> | null {
  if (s.conn === 'connecting' || s.conn === 'idle') return 'detecting';
  if (s.conn === 'error' && codexNotInstalled(s.connError)) return 'missing';
  if (s.conn === 'error' || codexIncompatible(s.codexCompat)) return 'error';
  return s.requiresAuth ? 'signin' : null;
}
