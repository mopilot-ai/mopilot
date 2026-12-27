// Whether two addresses are the same relay, however they are written (a host's letters have no case, a default port may stand there or not). A pairing code is accepted with it and a saved pair is taken up with it: a stricter look at either end would lose a computer.
/** @param {string} a @param {string} b */
export const sameRelay = (a, b) => new URL(a).href === new URL(b).href;
