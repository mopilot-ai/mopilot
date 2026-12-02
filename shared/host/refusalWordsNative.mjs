// What a Host's refusals of reading a native session say (`host.native.read`, #5576, Phase 4), merged into the table of refusal words (refusalWords.mjs): the cause naming the machine and, where there is one, the fix in place. None is a Retry of a message: a read sends none (the client reads again itself).

export const NATIVE_WORDS = {
  // the session was deleted on the machine (or made a link) after it was listed
  native_gone: (/** @type {{ machine: string }} */ c) => ({
    line: `This session is no longer on ${c.machine}.`,
    action: null,
    retry: false,
  }),
  // Codex's threads are read through the Host's own Codex, which a read never starts
  native_not_started: (/** @type {{ machine: string }} */ c) => ({
    line: `Codex isn't running on ${c.machine}. Start a Codex chat there to read its threads.`,
    action: 'newChat',
    retry: false,
  }),
  native_unreadable: (/** @type {{ machine: string }} */ c) => ({
    line: `${c.machine} couldn't read this session.`,
    action: null,
    retry: false,
  }),
};
