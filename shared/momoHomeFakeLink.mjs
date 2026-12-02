// The scripted home's `host-link` scenario (shared/momoHomeFake.mjs, #5474): tasks on the user's other machines (one waits for "Allow MoMo to use Mac mini"), the machines MoMo may use (one waits for Allow again after a move), and what allowing or removing one changes. No Host, no relay, no key.
import { IntentError } from './momoHomeApi.mjs';

const MIN = 60_000;

/** @param {string} machineId @param {string} name @param {string} id @param {object} more @param {number} now */
const task = (machineId, name, id, more, now) => ({
  id,
  title: '',
  doneMeans: 'The tests pass.',
  state: 'working',
  origin: 'asked',
  where: { machine: { machineId, name }, agent: 'Claude Code' },
  startedAt: now - 20 * MIN,
  attempts: 1,
  attemptCap: 3,
  step: 'Running the tests',
  nextCheck: null,
  failure: null,
  result: null,
  ...more,
});

/** The scenario's part of the scripted state. @param {() => number} now */
export const hostLinkState = (now) => {
  const t = now();
  return {
    tasks: [
      task(
        'mini',
        'Mac mini',
        't-allow',
        {
          title: 'Run the release tests',
          state: 'failed',
          step: null,
          failure: {
            code: 'machine-unreachable',
            message: 'MoMo isn’t allowed to use Mac mini yet.',
            machine: { machineId: 'mini', name: 'Mac mini' },
            agent: 'Claude Code',
            fix: { id: 'allow|mini|claude', label: 'Allow MoMo to use Mac mini' },
          },
        },
        t,
      ),
      task('ssh:runner@localhost', 'Runner', 't-runner', { title: 'Build the installer' }, t),
      task('cloud', 'Cloud machine', 't-cloud', { title: 'Check the nightly logs', state: 'needs_you', step: 'Waiting on you' }, t),
      task('studio', 'Studio', 't-home', { title: 'Sort Downloads' }, t),
    ],
    linked: [
      { machineId: 'ssh:runner@localhost', name: 'Runner', needsAllow: false },
      { machineId: 'cloud', name: 'Cloud machine', needsAllow: true },
    ],
  };
};

/** What a dev run gives the scripted home to allow and remove machines with: the app's real steps over a scripted relay (electron/app/momoDevLink.cjs). @typedef {{ allowMachine: (which: { home: string, target: string }) => Promise<unknown>, removeMachine: (which: { home: string, target: string }) => Promise<unknown> }} Link */

/**
 * MoMo may use the machine now: it stops waiting (or is listed), and a task that waited for it starts again, as the real home's Start again does.
 * @param {any} S @param {string} machineId @param {Link} [link] the app's steps, run first when given
 */
export async function allowLinked(S, machineId, link) {
  if (!S.linked) return;
  const name = S.machines.find((/** @type {any} */ m) => m.id === machineId)?.name;
  if (!name) throw new IntentError('That machine is not available.');
  await link?.allowMachine({ home: S.homeId, target: machineId });
  S.linked = S.linked.some((/** @type {any} */ m) => m.machineId === machineId)
    ? S.linked.map((/** @type {any} */ m) => (m.machineId === machineId ? { ...m, needsAllow: false } : m))
    : [...S.linked, { machineId, name, needsAllow: false }];
  S.tasks = S.tasks.map((/** @type {any} */ t) =>
    t.failure?.fix?.id?.startsWith(`allow|${machineId}|`) ? { ...t, state: 'working', failure: null, step: 'Starting again' } : t,
  );
}

/** MoMo no longer uses the machine: it leaves the list. @param {any} S @param {string} machineId @param {Link} [link] the app's steps, run first when given */
export async function removeLinked(S, machineId, link) {
  if (!S.linked) return;
  await link?.removeMachine({ home: S.homeId, target: machineId });
  S.linked = S.linked.filter((/** @type {any} */ m) => m.machineId !== machineId);
}
