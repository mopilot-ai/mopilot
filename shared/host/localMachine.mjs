// The local background Host's stable machine identity and address, shared by its producer and remote-only recovery controls.
export const LOCAL_HOST_ID = 'this-mac-host';
/** Local targets cannot be offered a remote sign-in or SSH terminal. */
export const isLocalHostId = (id) => id === 'local' || id === LOCAL_HOST_ID || id.startsWith('ssh:local:');
/** The address this Mac's own Host has in the registry: `local:<macOS user>`, one per macOS user (no Node here: the renderer reads this file too). @param {string} user */
export const localAddressOf = (user) => `local:${user}`;
