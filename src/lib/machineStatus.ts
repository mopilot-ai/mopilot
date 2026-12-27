// A machine's one status line in Settings › My machines: the first state that matches gives its dot, its words and at most one action ("Online · Claude Code, Codex"; "Codex needs sign-in · Sign in"; "Offline · seen 2 h ago"). One rule per state, so a new state (a Host's own report) is one more entry in MACHINE_STATES.
import type { HostMachineRow, MachineAgent } from './hostMachines';
import type { HostSigninView } from './hostSignin';
import type { HostInstallView } from './hostInstall';
import { RUNNING } from './hostSignin';
import { signinStatus } from './hostSigninCopy';
import { startLabel } from '../../shared/host/signinWords.mjs';
import { installLine } from './hostInstall';
import {
  KEEP_RUNNING_HINT,
  LINGER_HINT,
  LEAD_STATES,
  LOCAL_NETWORK_HINT,
  TAIL_STATES,
  installableAgents,
  installOffers,
  offlineCause,
  seenAgo,
  shownAgents,
} from '../../shared/host/machineLine.mjs';

export type MachineDot = 'ok' | 'warn' | 'off';
/** The one thing the row asks the person to do, for one agent. */
export type MachineAction = { kind: 'signin' | 'install'; agent: MachineAgent; label: string; expired?: boolean };
/** `title`: the registry's own sentence, as the line's tooltip, when the line says it shorter. */
export type MachineStatusLine = {
  dot: MachineDot;
  text: string;
  action?: MachineAction;
  title?: string;
  update?: { label: string };
  /** the Host is not where the app installed it: reinstall it over ssh (the Add install), or by command where there is no ssh */
  reinstall?: { label: string; by: 'ssh' | 'command' };
  check?: { label: string };
  /** a line to run on the machine, copied by a press */
  copy?: { label: string; text: string };
  /** the row's own Remove, when removing the machine here is the fix */
  remove?: { label: string };
};

/** What the row knows besides the machine: the clock, the sign-in it speaks about, and an install under way on it. */
export type MachineStatusContext = {
  now: number;
  signin: { agent: MachineAgent; view: HostSigninView } | null;
  installing: HostInstallView | undefined;
  /** this Mac's list of the machine's chats says its Host cannot give one (useHostChatIndex 'unsupported') */
  cannotList?: boolean;
  /** this app's version, for the line that asks to update a Host */
  appVersion?: string;
};
export type MachineState = {
  id: string;
  match: (m: HostMachineRow, c: MachineStatusContext) => boolean;
  line: (m: HostMachineRow, c: MachineStatusContext) => MachineStatusLine;
};

export { seenAgo, installableAgents, installOffers, LOCAL_NETWORK_HINT, KEEP_RUNNING_HINT, LINGER_HINT };

const ready = (m: HostMachineRow) => shownAgents(m.agents).filter((a) => a.state === 'ready');

const STEP_WORDS = { connecting: 'Connecting', waiting: 'Waiting for device', confirming: 'Confirming connection' } as const;
/** The two versions behind a line that asks to update a Host, each only when known. */
const versions = (m: HostMachineRow, app: string | undefined) =>
  [m.hostVersion && `Host ${m.hostVersion}`, app && `this app ${app}`].filter(Boolean).join(' · ');
/** The update a stale Host offers: the button, or where to run it for a machine added by command, which this Mac has no ssh to (#4912). */
const updateHere = (m: HostMachineRow, what: string, hint: string | undefined): MachineStatusLine =>
  m.id.startsWith('relay:')
    ? {
        dot: 'warn',
        text: `${what} · Update it on the machine`,
        title: [hint, 'No ssh from here. Run the update command on the machine.'].filter(Boolean).join('. '),
      }
    : { dot: 'warn', text: what, ...(hint && { title: hint }), update: { label: 'Update' } };

/** In order: the first state that matches says the line. The last one always matches. */
export const MACHINE_STATES: readonly MachineState[] = [
  // its Host removed this Mac: nothing it says matters until it is removed here (the note names the machine and the fix)
  { id: 'peer-removed', match: (m) => m.peerRemoved === true, line: (m) => ({ dot: 'warn', text: m.note, remove: { label: 'Remove' } }) },
  // this Mac is asking a machine it does not count online: the step reached, unless what is wrong is already known (nobody signed in, or its Host stopped, which offers Start Host)
  {
    id: 'connect-step',
    match: (m) => !!m.connecting && m.status === 'offline' && !m.waitingForLogin && !m.hostStopped,
    line: (m) => ({ dot: 'warn', text: STEP_WORDS[m.connecting!] }),
  },
  // the last ask got through to the machine and failed there: not the same as a machine that is not there
  {
    id: 'connect-failed',
    match: (m) => m.connectFailed === true && m.status === 'offline' && !m.waitingForLogin && !m.hostStopped,
    line: (m) => {
      const { cause, hint } = offlineCause(m.note, m.platform);
      return {
        dot: 'off',
        text: cause ? `Connection failed · ${cause}` : 'Connection failed',
        title: hint || m.note || undefined,
        check: { label: 'Check again' },
      };
    },
  },
  // a machine that does not answer (shared with the phone: shared/host/machineLine.mjs)
  ...(LEAD_STATES as readonly MachineState[]),
  {
    id: 'installing',
    match: (_m, c) => !!c.installing,
    line: (m, c) => ({ dot: ready(m).length ? 'ok' : 'warn', text: installLine(c.installing) }),
  },
  {
    id: 'signing-in',
    match: (_m, c) => !!c.signin,
    line: (_m, c) => {
      const { agent, view } = c.signin!;
      // the same plain words as the chat's sign-in card (hostSigninCopy.ts): the agent is named once, the code shown, a vendor's own words only as the tooltip
      const said = signinStatus(view, agent.label);
      // a cancelled one has nothing of its own to say: the agent still needs its sign-in
      const line = said ? `${said.text}${said.code ? `: ${said.code}` : ''}` : `${agent.label} needs sign-in`;
      const text = line.includes(agent.label) ? line : `${agent.label}: ${line}`;
      const title = said?.details ? { title: said.details } : {};
      // one under way shows its own code field and Cancel; one that ended without signing in is started again
      if (RUNNING.has(view.state)) return { dot: 'warn', text, ...title };
      return {
        dot: 'warn',
        text,
        ...title,
        action: {
          kind: 'signin',
          agent,
          label: startLabel(view.state),
          expired: view.state === 'expired',
        },
      };
    },
  },
  // a Host so old this Mac cannot even list its chats: the update is needed, not just offered (one of another build whose age cannot be told keeps its own line)
  {
    id: 'update-required',
    match: (m, c) => c.cannotList === true && m.hostStale === true && !m.hostDiffers && !m.update && m.pairedBy !== 'code',
    line: (m, c) => updateHere(m, 'Update required', versions(m, c.appVersion) || undefined),
  },
  // a Mac this one only controls updates itself: its old Host is said, with no button that could only be refused
  {
    id: 'host-update-there',
    match: (m) => m.pairedBy === 'code' && (m.hostStale === true || m.update === 'failed'),
    line: (m) => ({ dot: 'warn', text: 'Host is out of date', title: `Update MoPilot on ${m.name}.` }),
  },
  // the machine's Host updating from the app, and an old one that can be (the machine answers: an offline one is a state above)
  {
    id: 'host-update',
    match: (m) => m.update === 'running' || m.update === 'waiting' || m.update === 'failed' || m.hostStale === true || m.hostNewer === true,
    line: (m, c) => {
      if (m.update === 'running')
        return {
          dot: 'warn',
          text: m.updatePercent === undefined ? 'Updating Host…' : `Updating Host… ${m.updatePercent}%`,
          ...(m.updateError && { title: `Last try: ${m.updateError}` }),
        };
      if (m.update === 'waiting') return { dot: 'warn', text: 'Updates when idle', title: `Waiting for ${m.name} to finish its work.` };
      if (m.update === 'failed' && m.updateNeedsPair)
        return {
          dot: 'warn',
          text: 'Pair again',
          title: `${m.updateError || 'This Mac is not paired with the Host.'} Add this machine again with its pairing code.`,
        };
      // no Host where the app installed it: another try fails the same way; installing it again (the Add install, which keeps the machine and its chats) fixes it
      if (m.update === 'failed' && m.updateHostMissing) {
        const cause = m.updateError || 'MoPilot’s Host is not where this app installed it.';
        // no ssh from here (a machine added by command), or no address to reach it by: the one command to run there
        return m.id.startsWith('relay:') || !m.address
          ? {
              dot: 'warn',
              text: 'Host missing',
              title: `${cause} No ssh from here: run the Add by command line on ${m.name} to install it again.`,
              reinstall: { label: 'Get the command', by: 'command' },
            }
          : { dot: 'warn', text: 'Host missing', title: cause, reinstall: { label: 'Reinstall Host', by: 'ssh' } };
      }
      // the machine itself has to allow it, or be given a newer Host: the line to run there, then another try
      if (m.update === 'failed' && m.updateByCommand)
        return {
          dot: 'warn',
          text: 'Update failed',
          title: m.updateError || undefined,
          ...(m.updateCommand
            ? { copy: { label: 'Copy command', text: m.updateCommand }, update: { label: 'Try again' } }
            : { reinstall: { label: 'Get the command', by: 'command' as const } }),
        };
      if (m.update === 'failed')
        return { dot: 'warn', text: 'Update failed', title: m.updateError || undefined, update: { label: 'Try again' } };
      // Update would replace a Host newer than this app with the app's older build (#4923)
      if (m.hostNewer) return { dot: 'warn', text: 'Host is newer · Update MoPilot' };
      const hint = [versions(m, c.appVersion), m.hostDiffers && 'Update replaces the Host with this app’s build.']
        .filter(Boolean)
        .join('. ');
      return updateHere(m, m.hostDiffers ? 'Host differs from this app' : 'Host is out of date', hint || undefined);
    },
  },
  // what the machine's agents are ready for, and a reason otherwise (shared with the phone)
  ...(TAIL_STATES as readonly MachineState[]),
];

/** Whether this Mac can start the machine's stopped Host over ssh: a Mac's Keep-running Host is a system service only its administrator starts (electron/host/startHost.cjs refuses it). */
export const startable = (m: HostMachineRow) => m.hostStopped === true && !(m.platform === 'darwin' && m.startsAtBoot === 'yes');

export function machineStatus(m: HostMachineRow, c: MachineStatusContext): MachineStatusLine {
  // the last state matches every machine
  return (MACHINE_STATES.find((s) => s.match(m, c)) as MachineState).line(m, c);
}

/** Whether a refusal's sentence asks for the machine's Host to be updated ("Update the Host on that machine.", "Update Host on that machine to use this Mac’s sign-in.", "Update {machine} to switch agents.", "... Update it."). */
export const asksHostUpdate = (text: string | null | undefined): boolean =>
  !!text && /\bUpdate (the )?Host\b|\bto switch agents\b|\bUpdate it\.?$/.test(text);

/** The row's Host-update state for a machine, as a chat shows it beside a sentence that asks for the update: the same line the row says (so a button exists exactly where the row's Update does), or null when the row has no such state. */
export function hostUpdateLine(m: HostMachineRow): MachineStatusLine | null {
  const c: MachineStatusContext = { now: Date.now(), signin: null, installing: undefined };
  const state = MACHINE_STATES.find((s) => s.match(m, c)) as MachineState;
  return state.id === 'host-update' ? state.line(m, c) : null;
}
