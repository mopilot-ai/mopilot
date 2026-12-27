// The profile wiring of main (electron/app/browserProfilesWiring.cjs) over temp folders, for the profile tests.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createBrowserProfileWiring } = require('../../electron/app/browserProfilesWiring.cjs');

export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'profiles-'));

export function wiring({ storage = 'shared' } = {}) {
  const userData = tmp();
  const notes: any[] = [];
  const broadcasts: string[] = [];
  const asks: any[] = [];
  const sessionData = tmp();
  const sessions = new Map<any, string>();
  const live: any = {
    sessions: new Set(['pane-chat']),
    controller: { ref: () => ({ kind: 'claude' }) },
    computerUse: { broker: { ask: (...a: any[]) => (asks.push(a), { decision: 'deny' }) } },
  };
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
  };
  const made = createBrowserProfileWiring({
    app: { getPath: (name: string) => (name === 'userData' ? userData : sessionData) },
    safeStorage,
    live,
    storage: () => storage,
    supported: () => true,
    broadcast: (c: string) => broadcasts.push(c),
    panels: () => ({ partitionOf: (ses: any) => sessions.get(ses) ?? null, session: () => null }),
    pages: {
      tabs: () => ({ driver: (wc: any) => wc.driver ?? null, change: (...a: any[]) => notes.push(a) }),
      chatOf: (wc: any) => wc.chat,
      windows: () => ({ external: (...a: any[]) => notes.push(a) }),
      ask: (req: any) => ({ native: req }),
    },
  });
  return { made, userData, sessionData, sessions, broadcasts, asks, notes, live };
}
