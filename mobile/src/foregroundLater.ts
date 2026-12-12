// How long after a return to the foreground each reader that can wait runs, so they do not all take the first frames: the connection and the open chat go first. (Apart from platform/lifecycle so a reader names its wait without the native module.)
export const FOREGROUND_LATER = { push: 400, activity: 800, invite: 1200 } as const;
