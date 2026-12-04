// The phone v2 flag as the rebuilt chat screen reads it (transcript, header, cards, composer): bound once by the entry, false until then, so no screen or test reaches the keychain.
let flag: () => boolean = () => false;

/** The entry binds `phoneUi() === 'v2'` once. */
export const bindChatFlag = (read: () => boolean): void => {
  flag = read;
};

/** Whether this launch draws the rebuilt chat screen. */
export const chatV2 = (): boolean => flag();
