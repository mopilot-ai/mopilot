// The release fields of a machine's record and row (docs/compatibility.md): the app version that built its Host, and the oldest app and phone that Host asks for.
const { readFloors } = require('../../shared/compat.mjs');

/**
 * What a status answer, or the saved record, says of the Host's release. `hostFloors` is always set, so an answer that
 * asks for none clears what an earlier one asked.
 * @param {unknown} appVersion @param {unknown} floors
 */
const releaseOf = (appVersion, floors) => ({
  hostAppVersion: typeof appVersion === 'string' && appVersion.trim() !== '' ? appVersion : '',
  hostFloors: readFloors(floors),
});

/** What a machine's row says of its Host's release; floors only from a Host that asks for some. @param {{ hostAppVersion: string, hostFloors?: import('../../shared/compat.mjs').Floors }} r */
const releaseRow = (r) => ({ hostVersion: r.hostAppVersion, ...(r.hostFloors && { hostFloors: r.hostFloors }) });

module.exports = { releaseOf, releaseRow };
