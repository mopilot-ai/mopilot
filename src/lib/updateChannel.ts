// The update channels Settings offers: the ones the update feed gives this account (web/lib/releases.ts feedChannel), and the one it is on.
export type UpdateChannel = 'stable' | 'beta' | 'dogfood';

type Account = { internal?: boolean; features?: readonly string[] };

/** What the feed gives an account: Dogfood to staff, Beta to them and to invited testers, Stable to anyone, signed in or not. */
function channelsOf(account: Account | null | undefined): UpdateChannel[] {
  if (account?.internal) return ['stable', 'beta', 'dogfood'];
  return account?.features?.includes('beta') ? ['stable', 'beta'] : ['stable'];
}

/**
 * The channel picked, the ones to pick from, and whether the feed gives this account the picked one. A pick it does not give (signed out, an invitation
 * that ended) stays listed beside Stable: the app goes on asking for it, so it can come back or be left. Staff's Dogfood is Beta to a tester
 * (electron/updates/channel.cjs).
 */
export function channelPicker(
  pref: string | null | undefined,
  account: Account | null | undefined,
): { value: UpdateChannel; options: UpdateChannel[]; given: boolean } {
  const options = channelsOf(account);
  const picked = pref === 'beta' || pref === 'dogfood' ? pref : 'stable';
  const value = picked === 'dogfood' && options.length === 2 ? 'beta' : picked;
  return options.includes(value) ? { value, options, given: true } : { value, options: ['stable', value], given: false };
}
