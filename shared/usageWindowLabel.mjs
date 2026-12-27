// A plan window's short name from its length (45m, 5h, Weekly, 2d), the same in the window, in main's usage history and on a Host.

/** @param {number | null | undefined} mins @returns {string} "Limit" when the length is not known */
export const windowLabel = (mins) =>
  !mins
    ? 'Limit'
    : mins < 60
      ? `${mins}m`
      : mins <= 300
        ? `${Math.round(mins / 60)}h`
        : mins >= 10000
          ? 'Weekly'
          : `${Math.round(mins / 1440)}d`;
