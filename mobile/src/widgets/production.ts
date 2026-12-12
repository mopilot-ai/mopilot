// The app's widget files: kept only in a build that carries the widgets (the `widgets` phone target) or the shortcuts, whose "What needs me" answers from them.
import Constants from 'expo-constants';
import type { MobileRuntime } from '../contracts';
import { phonePrimitives } from '../platform/crypto';
import { onForeground, onLeaving } from '../platform/lifecycle';
import { createWidgetStore } from '../platform/widgetStore';
import type { PushController } from '../push/controller';
import { phoneTitleKeys } from '../push/production';
import { sealTitle } from '../push/sealedTitle';
import { createWidgets, type Widgets } from './controller';
import { onComputerTitles } from './signals';

type Extra = { phoneTargets?: { widgets?: boolean; shortcuts?: boolean }; appGroup?: string };

export function createProductionWidgets(
  runtime: MobileRuntime,
  push: Pick<PushController, 'titlesChoice' | 'subscribe'> | undefined,
  extra = Constants.expoConfig?.extra as Extra | undefined,
): Widgets | null {
  if (extra?.phoneTargets?.widgets !== true && extra?.phoneTargets?.shortcuts !== true) return null;
  const store = createWidgetStore(extra.appGroup);
  if (!store) return null;
  return createWidgets({
    runtime,
    store,
    titles: () => push?.titlesChoice() ?? null,
    onTitles: (listener) => {
      const off = push?.subscribe(listener);
      return () => void off?.();
    },
    onComputerTitles,
    async sealer(pairId) {
      const key = await phoneTitleKeys().of(pairId);
      if (!key) return null;
      const prim = phonePrimitives();
      return (ref, title) => sealTitle({ key, ref, title, nonce: prim.randomBytes(24), seal: prim.aeadSeal });
    },
    foreground: onForeground,
    leaving: onLeaving,
  });
}
