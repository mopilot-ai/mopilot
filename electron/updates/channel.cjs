// The update channel an install follows. Dogfood builds are for internal (staff) MoPilot accounts;
// anyone else who picked it, or who signed out, follows beta instead.
// The feed has the last word (Beta is for staff and invited testers): src/lib/updateChannel.ts offers only what it gives.
function updateChannel(pref, internal) {
  if (pref === 'dogfood') return internal ? 'dogfood' : 'beta';
  return pref === 'beta' ? 'beta' : 'stable';
}

module.exports = { updateChannel };
