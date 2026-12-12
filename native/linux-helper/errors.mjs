// The JSON-RPC errors the Linux helper answers, with the codes and reasons main switches on (as native/helper's HelperError).

export class HelperError extends Error {
  /** @param {number} code @param {string} reason @param {string} message */
  constructor(code, reason, message) {
    super(message);
    this.code = code;
    this.reason = reason;
  }
}

/** @param {string} why */
export const invalidParams = (why) => new HelperError(-32602, 'invalid_params', why);
/** @param {string} why */
export const refused = (why) => new HelperError(2, 'target_refused', `refused: target is ${why}`);
export const unauthorized = () => new HelperError(7, 'unauthorized', 'unauthorized');
/** A method this helper does not serve: told apart from an unknown one, which main reads as an outdated helper. @param {string} method @param {string} [why] */
export const unsupported = (method, why = 'computer use on Linux can only look so far') =>
  new HelperError(15, 'unsupported', `${method} is not available on Linux: ${why}`);
/** @param {string} why */
export const noWindows = (why) => new HelperError(16, 'no_windows', why);
/** @param {string} why */
export const internal = (why) => new HelperError(-32603, 'internal', why);
