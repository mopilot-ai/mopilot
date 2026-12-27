// The registrations a signed-in phone makes with the relay on its one authenticated socket (its alert token and its Live Activity token), opened for them when it is down.
export interface RelayTokens {
  registerPush(platform: 'apns' | 'fcm', token: string): Promise<unknown>;
  unregisterPush(): Promise<unknown>;
  registerActivity(token: string): Promise<unknown>;
  unregisterActivity(): Promise<unknown>;
}

export function relayTokenMethods(relay: RelayTokens, onLink: (task: () => Promise<unknown>) => Promise<unknown>) {
  const tell = async (task: () => Promise<unknown>) => void (await onLink(task));
  return {
    pushRegister: (platform: 'apns' | 'fcm', token: string) => tell(() => relay.registerPush(platform, token)),
    pushUnregister: () => tell(() => relay.unregisterPush()),
    activityRegister: (token: string) => tell(() => relay.registerActivity(token)),
    activityUnregister: () => tell(() => relay.unregisterActivity()),
  };
}
