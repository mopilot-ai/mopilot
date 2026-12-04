// Mounts the production phone app for isolated native composer acceptance.
import { registerRootComponent } from 'expo';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { MobileApp } from './src/MobileApp';
import { runtime, media } from './phone-composer-native-fixture';
// sheets and the image viewer need the root the production App.tsx draws around the app
registerRootComponent(() => (
  <GestureHandlerRootView style={{ flex: 1 }}>
    <MobileApp runtime={runtime} media={media} />
  </GestureHandlerRootView>
));
