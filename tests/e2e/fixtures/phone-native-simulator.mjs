// How long a native phone check waits for a simulator it just created to finish its first boot: on a hosted runner that is
// data migration and first-launch indexing, minutes when the machine has just compiled the app, far past the two minutes
// the checks give a quick command (#6079).
export const SIMULATOR_BOOT_MS = 6 * 60_000;

// How long the first launch of a just-installed app may take on that simulator: the system is still settling, and the
// two minutes of a quick command ran out on a slow hosted runner (run 47104546316).
export const FIRST_LAUNCH_MS = 5 * 60_000;
