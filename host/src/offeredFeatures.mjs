// The features a Host offers in its hello: the declared ones, less those that need something this Host was built without (a data directory for the chat journal, a source for the `/` menu's commands), so a client never agrees on a feature that would be refused.
import { SIDE_CHAT_FEATURE } from '../../shared/host/sideChats.mjs';
import { SELF_UPDATE_FEATURE, SELF_UPDATE_IF_FEATURE } from '../../shared/host/selfUpdate.mjs';

/** Features that need a data directory. */
const NEEDS_DATA_DIR = [
  'journalLifecycle',
  'historyPages',
  'chatList',
  'chatPaging',
  'chatEvents',
  'nativeList',
  'nativeEvents',
  'nativeRead',
  SIDE_CHAT_FEATURE,
];

/** Features only a Host built to find native sessions (`hosts.nativeSessions`, #5576) offers. */
const NEEDS_NATIVE = ['nativeList', 'nativeEvents', 'nativeRead'];

/** @param {string[]} features @param {{ dataDir?: string, commands?: unknown, codePair?: unknown, nativeSessions?: unknown, planUsage?: unknown, selfUpdate?: unknown }} has */
export const offeredFeatures = (features, { dataDir, commands, codePair, nativeSessions, planUsage, selfUpdate }) =>
  features.filter(
    (f) =>
      (dataDir || !NEEDS_DATA_DIR.includes(f)) &&
      (commands || f !== 'commands') &&
      (planUsage || f !== 'planUsage') &&
      (codePair || f !== 'codePair') &&
      (selfUpdate || (f !== SELF_UPDATE_FEATURE && f !== SELF_UPDATE_IF_FEATURE)) &&
      (nativeSessions || !NEEDS_NATIVE.includes(f)),
  );
