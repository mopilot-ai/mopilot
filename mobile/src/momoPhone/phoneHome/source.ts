// Selects the phone's direct MoMo channel by home identity, independently of the desktop connection.

export type Source = {
  /** What the Mac's hello says of this account: true or false once it answered, null while it has not (or cannot). */
  macAllowed: boolean | null;
  /** The Mac was asked and gave no answer in its time, or the phone is away from it. */
  macSilent: boolean;
  /** A Mac once said this account may see MoMo (kept sealed on the phone). */
  invited: boolean;
  /** How many Hosts the phone holds an enrollment with. */
  hosts: number;
  /** The account's last known home is itself enrolled, not merely another Host on the account. */
  homeEnrolled?: boolean;
  /** A desktop explicitly revoked access for this account. */
  revoked?: boolean;
  /** An account-service invite, with no desktop selected to ask. */
  noDesktop?: boolean;
};

export const phoneHomeNow = (s: Source): boolean =>
  !s.revoked && s.invited && s.hosts > 0 && (s.noDesktop === true || s.homeEnrolled === true || (s.macAllowed === null && s.macSilent));
