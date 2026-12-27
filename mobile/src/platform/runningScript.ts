// Which JavaScript bundle is running, as React Native reports it: read when asked, because a plain Node test cannot load react-native.
import { scriptUrlOf } from '../appVersion';

export function runningScript(load: () => unknown = () => require('react-native').NativeModules.SourceCode): string | undefined {
  try {
    return scriptUrlOf(load());
  } catch {
    return undefined;
  }
}
