// What MoMo's home is told when it cannot use one of the user's other machines (host/src/momoTasks/homeClient.mjs): the words of the machine_* refusals, merged into the table of refusalWords.mjs.
export const LINK_WORDS = {
  machine_offline: (c) => ({ line: `${c.machine} is asleep or offline.`, action: null, retry: true }),
  machine_changed: (c) => ({
    line: `That isn't the machine MoMo was allowed to use as ${c.machine}. Allow it again.`,
    action: null,
    retry: false,
  }),
  machine_lost: (c) => ({
    line: `The connection to ${c.machine} was lost while starting, so it may have started. Retry checks.`,
    action: null,
    retry: true,
  }),
  machine_not_allowed: (c) => ({ line: `MoMo isn't allowed to use ${c.machine} yet.`, action: null, retry: false }),
  // the other machine refused something MoMo asked for there, in its own sentence ("this machine" named)
  machine_refused: (c) => {
    const text = (c.message?.trim() || "doesn't let MoMo do that.").replace(/\bthis machine\b/gi, c.machine);
    return { line: text.includes(c.machine) ? text : `${c.machine}: ${text}`, action: null, retry: false };
  },
  machine_link_unknown: (c) => ({ line: `MoMo can't reach ${c.machine} through the relay. Allow it again.`, action: null, retry: false }),
};
