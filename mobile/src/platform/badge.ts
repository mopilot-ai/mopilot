// The app icon badge bound to expo-notifications (the permission and the number) and SecureStore (the choice and what was last counted).
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { keychain } from '../bounded';
import { createBadge } from '../badge';

const KEY = 'appBadge';

export const createProductionBadge = () =>
  createBadge({
    port: {
      async request() {
        const p = await Notifications.requestPermissionsAsync({ ios: { allowAlert: false, allowSound: false, allowBadge: true } });
        return p.granted && (Platform.OS !== 'ios' || p.ios?.allowsBadge === true);
      },
      set: (count) => Notifications.setBadgeCountAsync(count),
    },
    store: { read: () => keychain(SecureStore.getItemAsync(KEY)), write: (value) => keychain(SecureStore.setItemAsync(KEY, value)) },
  });
