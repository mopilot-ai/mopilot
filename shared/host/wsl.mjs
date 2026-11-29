// How a WSL distribution is told apart, in the words both sides use: the Host installs its service as a Windows task there (host/src/windowsService.mjs), and the app's install then has no systemd unit to start (electron/host/installCommands.cjs).
/** The files WSL registers for starting Windows programs (`WSLInterop-late` in WSL 2.x); either one present means a distribution that can. */
export const WSL_INTEROP_FILES = Object.freeze(['/proc/sys/fs/binfmt_misc/WSLInterop', '/proc/sys/fs/binfmt_misc/WSLInterop-late']);

/**
 * The same test as a POSIX shell condition, which also needs `wslpath` to answer: the Host's install asks it for the distribution's
 * Windows name (host/src/windowsService.mjs `WSL_FACTS_SCRIPT`), so a distribution where it does not answer gets no task.
 */
export const WSL_INTEROP_TEST = `{ ${WSL_INTEROP_FILES.map((f) => `[ -e ${f} ]`).join(' || ')}; } && wslpath -w / >/dev/null 2>&1`;
