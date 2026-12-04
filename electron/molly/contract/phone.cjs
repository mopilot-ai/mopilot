// The bots for paired phones, as the remote service asks for them: main's Molly wiring (electron/app/ipc/molly.cjs) sets the API (molly/phone.cjs) and whether bots are on, and the remote service reads it (null while bots are off, which hides every `bots.*`). A lower layer reads it here so neither imports the other.

/** @type {(() => object | null) | null} */
let provider = null;

/** Sets how the phones' bots API is read; returns a function that unsets it, if it is still this one. @param {() => object | null} fn */
function setBotsPhone(fn) {
  provider = fn;
  return () => {
    if (provider === fn) provider = null;
  };
}

/** The bots' phone API now, or null (bots off, or not wired yet). */
const botsForPhones = () => (provider ? provider() : null);

module.exports = { setBotsPhone, botsForPhones };
