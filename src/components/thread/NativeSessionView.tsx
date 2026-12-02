// A session someone started outside MoPilot on a machine, opened from its sidebar row (flag `hosts.nativeSessions`): its transcript as the machine's Host serves it (`host.native.read`, oldest first, turned into turns by main), drawn by the chat view's own turn renderer, read again every few seconds while the window shows it; a long one is read page after page only while the view is open and the window shows it. No composer: in its place the line that says why. The machine is in the header; what keeps it from being read is said in the Host's words.
import { useCallback, useEffect, useRef, useState } from 'react';
import { native } from '../../lib/native';
import { unwrap } from '../../lib/hostFolders';
import '../../lib/native/hostNative';
import type { TurnState } from '../../store/types';
import { useHostMachines } from '../../lib/hostMachines';
import { visiblePoll } from '../../lib/visiblePoll';
import { errorText } from '../../lib/ignored';
import { refusalWords } from '../../../shared/host/refusalWords.mjs';
import { TurnView } from './view/TurnView';
import { Lock } from '../ui/icons';
import { nativeActivity } from '../../session/nativeActivity';

/** How often an open session is read again while the window shows it. */
export const NATIVE_POLL_MS = 4000;
/** The strip where a chat's composer would be. */
export const READ_ONLY_STRIP = 'Started outside MoPilot · read-only';

const NO_ANSWERS: ReadonlyMap<string, Record<number, string>> = new Map();
const NO_CALLS: ReadonlySet<string> = new Set();

type Problem = { line: string; retry: boolean; code?: string };

/** What a refused or failed read says: the Host's words for a Codex that is not running, the table's for the rest, else a plain failure with Try again. */
export function readProblem(error: unknown, machine: string): Problem & { stop: boolean } {
  const code = (error as { code?: string })?.code;
  if (code === 'native_not_started') {
    const said = errorText(error);
    return { line: said || refusalWords(code, { machine })!.line, retry: false, stop: false };
  }
  // a listed session the Host no longer knows (its transcript deleted, then a scan) is gone, as the table says for native_gone
  const words = refusalWords(code === 'chat_unknown' ? 'native_gone' : code, { machine });
  if (words) return { line: words.line, retry: words.retry, stop: true, code };
  return { line: `Couldn't read this session on ${machine}.`, retry: true, stop: true, code };
}

export function NativeSessionView({ machineId, chatId, title }: { machineId: string; chatId: string; title?: string }) {
  const { machines } = useHostMachines();
  const machine = machines.find((m) => m.id === machineId);
  const name = machine?.name ?? 'This machine';
  const offline = !machine || machine.status === 'offline';
  const [turns, setTurns] = useState<TurnState[] | null>(null);
  const [older, setOlder] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // the polling whose read is out: its next tick waits for it; a stopped view reads only on Try again
  const busy = useRef(0);
  const [stopped, setStopped] = useState(false);

  // the reads this view's polling started: a view gone or a poll stopped bumps it, and a read of an older one reads no further page
  const reads = useRef(0);

  const read = useCallback(
    async (own: number) => {
      if (busy.current === own) return;
      busy.current = own;
      // the view is keyed by its session (NativeSessionRoute.tsx): what a read answers is always this session's
      try {
        for (let more = true; more; ) {
          const page = await unwrap(native.hostNative.read(machineId, chatId));
          if (reads.current !== own) return;
          // a hidden window reads no further page: main goes on from here when it shows again
          more = page.more && document.visibilityState !== 'hidden';
          setTurns(page.turns);
          setOlder(page.older);
          setProblem(null);
        }
      } catch (error) {
        if (reads.current !== own) return;
        const p = readProblem(error, name);
        setProblem({ line: p.line, retry: p.retry, code: p.code });
        if (p.stop) setStopped(true);
      } finally {
        if (busy.current === own) busy.current = 0;
      }
    },
    [machineId, chatId, name],
  );

  useEffect(() => {
    if (offline || stopped) return;
    const own = ++reads.current;
    void read(own);
    const stop = visiblePoll(`native-session:${machineId}:${chatId}`, NATIVE_POLL_MS, () => void read(own));
    return () => {
      reads.current++;
      stop();
    };
  }, [offline, stopped, read, machineId, chatId]);

  const threadId = `native-view:${machineId}:${chatId}`;
  const ux = nativeActivity(chatId);
  const list = turns ?? [];
  return (
    <div className="thread-view native-session-view" data-native-session-view={chatId}>
      <header className="native-session-head">
        <span className="native-session-title">
          <bdi>{title || 'Untitled session'}</bdi>
        </span>
        <span className="native-session-machine">{name}</span>
      </header>
      <div className="thread-scroll-wrap">
        <div className="thread-scroll">
          <div className="thread-column">
            {offline ? (
              <div className="error-banner">
                <span className="error-banner-text">{name} is offline.</span>
              </div>
            ) : problem ? (
              <div className="error-banner" data-native-error={problem.code}>
                <span className="error-banner-text">{problem.line}</span>{' '}
                {problem.retry && (
                  <button
                    type="button"
                    className="btn-pill soft"
                    onClick={() => {
                      // the read starts again with the poll
                      setProblem(null);
                      setStopped(false);
                    }}
                  >
                    Try again
                  </button>
                )}
              </div>
            ) : null}
            {turns === null && !offline && !problem && <div className="thread-loading">Loading…</div>}
            {older && <div className="load-older">Earlier turns aren't shown</div>}
            {list.map((turn, i) => (
              <div key={turn.id} className="turn-slot" data-turn-slot={turn.id}>
                <TurnView
                  turn={turn}
                  cwd=""
                  threadId={threadId}
                  ux={ux}
                  isLast={i === list.length - 1}
                  live={false}
                  readOnly
                  foreign
                  questionAnswers={NO_ANSWERS}
                  runningCalls={NO_CALLS}
                />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="thread-composer-area">
        <div className="read-only-note">
          <Lock size={13} /> {READ_ONLY_STRIP}
        </div>
      </div>
    </div>
  );
}
