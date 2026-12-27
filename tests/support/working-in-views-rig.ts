// A WorkingInViews (electron/capabilities/workingInViews.cjs) over a scripted helper, with a clock the test moves.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { WorkingInViews } = require('../../electron/capabilities/workingInViews.cjs');

export function rig(o: any = {}) {
  let now = 1000;
  const calls: any[] = [];
  const helper = {
    permissionStatus: async () => {
      calls.push(['permissions']);
      if (o.permThrows) throw new Error('down');
      return { screenRecording: o.screen ?? true };
    },
    resolveApps: async (q: string[]) => {
      calls.push(['resolve', q]);
      return 'resolved' in o
        ? o.resolved
        : { apps: [{ query: q[0], app: { bundleId: 'com.apple.TextEdit', name: 'TextEdit', running: true, pid: 42 } }] };
    },
    call: async (method: string, params: any, opts: any) => {
      calls.push([method, params, opts]);
      if (o.shotThrows) throw new Error('nope');
      return 'shot' in o ? o.shot : { jpeg: 'SlBH', mimeType: 'image/jpeg' };
    },
  };
  const opened: any[] = [];
  const v = new WorkingInViews({
    helper,
    enabled: () => o.enabled ?? true,
    ...(o.windowOf ? { windowOf: o.windowOf } : {}),
    now: () => now,
    open: async (args: string[]) => {
      if (o.openThrows) throw new Error('no app');
      opened.push(args);
    },
  });
  return { v, helper, calls, opened, tick: (ms: number) => (now += ms) };
}
