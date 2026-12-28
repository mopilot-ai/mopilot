// Production entry creates the real runtime; preview and tests inject their own into MobileApp.
import { mark } from './src/launchTrace';
import { enableTransitionDeferral } from './src/transition';
import { lazy, Suspense, useEffect, useState } from 'react';
import Constants from 'expo-constants';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createMobileRuntime } from './src/runtime';
import { MobileApp } from './src/MobileApp';
import { provideBadge } from './src/badge';
import { createProductionBadge } from './src/platform/badge';
import { provideKeptFiles } from './src/keptFiles';
import { createProductionKeptFiles, keepFilesOn } from './src/platform/keptFiles';
import { createProductionPush } from './src/push/production';
import { createProductionLiveActivity } from './src/push/liveActivityProduction';
import { createProductionAppearance } from './src/platform/appearance';
import { createProductionHomeLayout } from './src/platform/homeLayout';
import { createProductionHaptics } from './src/platform/haptics';
import { openChatCache, openListCache, openPictureCache } from './src/platform/chatStore';
import { openKeptDrafts } from './src/platform/draftStore';
import { openTraceStore } from './src/platform/traceStore';
import { attachTraceStore } from './src/launchTrace';
import { openMomoCache } from './src/platform/momoStore';
import { markMomoHomeUsed, momoHomeWasUsed, openMomoHomeCache } from './src/platform/momoHomeStore';
import { MomoHomeCacheProvider } from './src/screens/momoPhone/HomeCacheProvider';
import { startDevPairLink } from './src/platform/devPairLink';
import { nativeMedia } from './src/platform/media';
import { displayVersion } from './src/appVersion';
import { runningScript } from './src/platform/runningScript';
import { phoneName } from './src/phoneName';
import { deviceModel } from './src/platform/deviceModel';
import { endpoints } from './src/platform/endpoints';
import { hostChatFlag } from './src/platform/hostChatFlag';
import { devEndpointsOf } from './src/endpoints';
import { createProductionShare } from './src/share/production';
import { ShareContext } from './src/share/context';
import { createProductionWidgets } from './src/widgets/production';
import { setInPlaceSelection } from './src/platform/inPlaceSelection';
import { nativeGate } from './src/presentation/nativeGate';
import './src/platform/selectableTextNative';
import './src/platform/edgeNative';
import './src/platform/heldMenuNative';

/** A developer build made with MOPILOT_SELECTABLE_PROBE=1 opens the #4837 probe instead of the app; the probe's code is not loaded otherwise. */
const SelectableTextProbe = lazy(() => import('./src/screens/SelectableTextProbe').then((m) => ({ default: m.SelectableTextProbe })));

export default function App() {
  const extra = Constants.expoConfig?.extra as { selectableProbe?: boolean } | undefined;
  return extra?.selectableProbe ? (
    <Suspense fallback={null}>
      <SelectableTextProbe />
    </Suspense>
  ) : (
    <MainApp />
  );
}

/** A development build: the performance log shows its developer-only rows. */
const developer = (Constants.expoConfig?.extra as { development?: unknown } | undefined)?.development === true;

function MainApp() {
  setInPlaceSelection((Constants.expoConfig?.extra as { inPlaceSelection?: boolean } | undefined)?.inPlaceSelection === true);
  // native text views are mounted when a chat is still and the run is near the screen, not all at once (#5369)
  nativeGate.configure(true);
  // before the runtime: it reads back what waited, and a build that keeps files has them ready for it
  useState(() => keepFilesOn() && provideKeptFiles(createProductionKeptFiles()));
  const [runtime] = useState(() => createMobileRuntime(endpoints.relayUrl, endpoints.dev, hostChatFlag));
  const [momoCache] = useState(() => openMomoCache().catch(() => null));
  const [rowCache] = useState(() => openChatCache().catch(() => null));
  const [listCache] = useState(() => openListCache().catch(() => null));
  const [pictureCache] = useState(() => openPictureCache().catch(() => null));
  const [keptDrafts] = useState(() => openKeptDrafts().catch(() => null));
  // the launch and chat-open timings Settings › About lists; a store that will not open leaves them unsaved
  useState(() => void openTraceStore().then(attachTraceStore, () => undefined));
  // runs for the app's whole life, not only while Settings is open: the switch, the activity and its relay token
  const [liveActivity] = useState(() => createProductionLiveActivity(runtime));
  // signing out ends the activity and drops its relay token while the session still authenticates
  const [push] = useState(() =>
    createProductionPush(runtime, { beforeSignOut: () => liveActivity.forget(), liveActivity, lists: listCache }),
  );
  useEffect(() => {
    void liveActivity.start();
    return () => liveActivity.stop();
  }, [liveActivity]);
  // a build with the share extension sends what it left in the App Group; any other build has no queue
  const [share] = useState(() => createProductionShare(runtime));
  useEffect(() => share?.start(), [share]);
  // a build with the widgets keeps their files in the App Group; any other build writes none
  const [widgets] = useState(() => createProductionWidgets(runtime, push));
  useEffect(() => widgets?.start(), [widgets]);
  // a build with a dev host pairs from `mopilot://pair?code=...` (mobile/src/devPairLink.ts); any other build ignores such links
  useEffect(() => startDevPairLink(runtime, phoneName(Constants, deviceModel()), endpoints.dev), [runtime]);
  // the saved System/Light/Dark choice is applied here, as soon as it is read
  const [appearance] = useState(() => {
    const control = createProductionAppearance();
    control.read().catch(() => undefined);
    return control;
  });
  useState(() => enableTransitionDeferral());
  useEffect(() => mark('first-paint'), []);
  // the opt-in app icon badge: the setting reads it, the home reports to it, and signing out or removing a computer forgets
  const [badge] = useState(() => {
    const made = createProductionBadge();
    provideBadge(made);
    void made.load();
    return made;
  });
  useEffect(() => badge.follow(runtime), [badge, runtime]);
  // the saved By project / By state choice of the Chats home is read by the home itself
  const [homeLayout] = useState(createProductionHomeLayout);
  // the saved Haptic feedback choice is read once; until then haptics play
  const [haptics] = useState(() => {
    const control = createProductionHaptics();
    control.read().catch(() => undefined);
    return control;
  });
  return (
    // gestures (drawer, sheets, image viewer) are recognised on the UI thread through this root
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ShareContext.Provider value={share}>
        <MomoHomeCacheProvider runtime={runtime} open={openMomoHomeCache} wasUsed={momoHomeWasUsed} mark={markMomoHomeUsed}>
          <MobileApp
            runtime={runtime}
            media={nativeMedia}
            momo={{ cache: momoCache }}
            rows={rowCache}
            lists={listCache}
            pictures={pictureCache}
            keptDrafts={keptDrafts}
            push={push}
            appearance={appearance}
            haptics={haptics}
            developer={developer}
            homeLayout={homeLayout}
            version={displayVersion(Constants, {
              scriptUrl: runningScript(),
              pushedCommit: process.env.EXPO_PUBLIC_MOPILOT_PUSHED_COMMIT,
            })}
            phoneName={phoneName(Constants, deviceModel())}
            devEndpoints={devEndpointsOf(endpoints)}
          />
        </MomoHomeCacheProvider>
      </ShareContext.Provider>
    </GestureHandlerRootView>
  );
}
