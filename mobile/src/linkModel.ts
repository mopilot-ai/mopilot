// The link model's fields, its starting point and the read-only snapshot of it: kept apart from the rules so the reducer stays small.
import type { DownCause, Halt, LinkModel, LinkSnapshot, LinkState, NetType } from './linkTypes';

export interface Dial {
  epoch: number;
  deadlineAt: number;
  net: NetType;
  startedAt: number;
}
export interface Check {
  epoch: number;
  startedAt: number;
  answerAt: number;
}
export interface Model extends LinkModel {
  state: LinkState;
  cause: DownCause | null;
  epoch: number;
  net: NetType;
  wants: string[];
  /** The wants that also run in the background. */
  urgent: string[];
  halted: Halt | null;
  bg: boolean;
  bgAt: number;
  parked: boolean;
  parkAt: number | null;
  live: number | null;
  socketNet: NetType | null;
  dial: Dial | null;
  dialAt: number | null;
  lastDialAt: number;
  heldAt: number | null;
  failures: number;
  /** Dials in a row that ran out of their time: the next one gets twice as long, so a path that is only slow gets through. */
  slowDials: number;
  refusals: number;
  upSince: number | null;
  downSince: number | null;
  check: Check | null;
  /** Questions in a row that got no answer, and until when that makes the next one wait longer. */
  missed: number;
  patientUntil: number;
  waiting: boolean;
  queued: number;
  silentAt: number | null;
  /** Questions in a row that only the relay answered, while the computer's own answer is still awaited. */
  asked: number;
  rtt: number | null;
  /** Bytes per second up, and below it down (`download`). */
  goodput: number | null;
  /** The large message on its way to the phone: its size, since when, and until when nothing else is expected. */
  incoming: { bytes: number; at: number; by: number } | null;
  download: number | null;
  /** The network the round trip and the two speeds were measured on. */
  measuredOn: NetType | null;
  lastInbound: number;
  lastActivity: number;
  expiresAt: number | null;
  renewAt: number | null;
  renewBy: number | null;
  renewFails: number;
  verdict: boolean;
  armed: number | null;
  seed: number;
}

/** `seed` feeds the model's own generator, so a reducer run is repeatable and Math.random is never called here. */
export function initialLinkModel(now: number, net: NetType, seed = 1): LinkModel {
  const m: Model = {
    opaque: true,
    state: 'idle',
    cause: null,
    epoch: 0,
    net,
    wants: [],
    urgent: [],
    halted: null,
    bg: false,
    bgAt: now,
    parked: false,
    parkAt: null,
    live: null,
    socketNet: null,
    dial: null,
    dialAt: null,
    lastDialAt: Number.NEGATIVE_INFINITY,
    heldAt: null,
    failures: 0,
    slowDials: 0,
    refusals: 0,
    upSince: null,
    downSince: null,
    check: null,
    missed: 0,
    patientUntil: 0,
    waiting: false,
    queued: 0,
    silentAt: null,
    asked: 0,
    rtt: null,
    goodput: null,
    incoming: null,
    download: null,
    measuredOn: null,
    lastInbound: now,
    lastActivity: now,
    expiresAt: null,
    renewAt: null,
    renewBy: null,
    renewFails: 0,
    verdict: false,
    armed: null,
    seed: seed >>> 0,
  };
  return m;
}

export function snapshotOf(model: LinkModel): LinkSnapshot {
  const m = model as Model;
  return { state: m.state, cause: m.cause, upSince: m.upSince, downSince: m.downSince, epoch: m.epoch, checking: m.check !== null };
}
