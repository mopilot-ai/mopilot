// The app's share queue: built only in a build that carries the share extension (the `share` phone target).
import Constants from 'expo-constants';
import type { MobileRuntime } from '../contracts';
import { onForeground } from '../platform/lifecycle';
import { createShareStore } from '../platform/shareStore';
import { createShare, type Share } from './controller';

type Extra = { phoneTargets?: { share?: boolean }; appGroup?: string };

export function createProductionShare(runtime: MobileRuntime, extra = Constants.expoConfig?.extra as Extra | undefined): Share | null {
  if (extra?.phoneTargets?.share !== true) return null;
  const store = createShareStore(extra.appGroup);
  return store ? createShare({ runtime, store, foreground: onForeground }) : null;
}
