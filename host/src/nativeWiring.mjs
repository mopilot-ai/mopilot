// Starts the native-session discoverers of a Host that was asked to find them (#5576, Phase 4; flag `hosts.nativeSessions`, env `MOPILOT_HOST_NATIVE_SESSIONS=1` on the Host): the protocol's `nativeSessions` option, the consumer it hands the index's handler (a scan only when a client that may see the rows lists or watches them, a page of one session's transcript only when such a client reads it), and the stop. A Host without the switch gets nothing, so it offers no native feature.
import { createNativeDiscoverer } from './native/discoverer.mjs';
import { createNativeRead } from './nativeRead.mjs';

/**
 * @param {object} o
 * @param {Record<string, string | undefined>} o.env
 * @param {import('./native/discoverer.mjs').NativeCapability[]} o.caps one per agent family that can say what it holds
 * @param {{ shares: (p: string) => Promise<boolean>, roots: () => Promise<string[]> }} o.hostFs whether a folder is one this Host shares (real path, this system's case rules, denied folders), and the folders it shares as real paths
 * @param {(message: string) => void} [o.report]
 * @param {Partial<Parameters<typeof createNativeDiscoverer>[0]>} [o.tune] a test's timers and limits
 * @param {Partial<Parameters<typeof createNativeRead>[0]>} [o.readTune] a test's read timer and page bytes
 */
export function nativeSessionsFor({ env, caps, hostFs, report, tune, readTune }) {
  // switched off: no option (so the protocol offers no native feature) and nothing to stop
  if (env.MOPILOT_HOST_NATIVE_SESSIONS !== '1') return { option: undefined, close: () => undefined };
  /** @type {ReturnType<typeof createNativeDiscoverer>[]} */
  const running = [];
  /** How many clients that may see native rows are watching. */
  let watchers = 0;
  return {
    /** What the protocol is given: it hands over the index once, and gets back what asks the discoverers for work. @type {{ attach: (index: any) => { demand: () => Promise<unknown>, watching: () => () => void, notes: () => { family: string, reason: string, words: string }[], read: ReturnType<typeof createNativeRead> } }} */
    option: {
      attach(index) {
        for (const cap of caps)
          running.push(
            createNativeDiscoverer({
              cap,
              index,
              report,
              inRoots: (folder) => hostFs.shares(folder),
              roots: () => hostFs.roots(),
              ...tune,
            }),
          );
        return {
          read: createNativeRead({ caps, inRoots: (folder) => hostFs.shares(folder), report, ...readTune }),
          demand: () => Promise.all(running.map((d) => d.demand())),
          notes: () => running.flatMap((d) => d.notes()),
          watching() {
            if (watchers++ === 0) for (const d of running) d.start();
            let ended = false;
            return () => {
              if (ended) return;
              ended = true;
              if (--watchers === 0) for (const d of running) d.rest();
            };
          },
        };
      },
    },
    close() {
      for (const d of running.splice(0)) d.stop();
      watchers = 0;
    },
  };
}
