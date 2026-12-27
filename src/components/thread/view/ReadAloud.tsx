// A finished reply's "Read aloud" action: start, or Pause / Continue, Stop and the speed and voice menu while this reply is read.
import { useEffect, useRef, useSyncExternalStore, type Ref } from 'react';
import { useStore, setPrefs } from '../../../store/core';
import { READ_ALOUD_RATES, restartSentence, startReading, stopReading, toggleReadingPause, useReadAloud } from '../../../session/readAloud';
import { Menu, MenuItem, MenuLabel, MenuSeparator, Tooltip, useAnchor } from '../../ui/Popover';
import { Ellipsis, Pause, Play, Square, Volume2 } from '../../ui/icons';

const subscribe = (changed: () => void) => {
  window.speechSynthesis?.addEventListener('voiceschanged', changed);
  return () => window.speechSynthesis?.removeEventListener('voiceschanged', changed);
};
/** How many voices the system has; the list arrives after the page does. */
const voiceCount = () => window.speechSynthesis?.getVoices().length ?? 0;

function Action({
  label,
  onClick,
  children,
  ref,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <Tooltip label={label}>
      <button ref={ref} type="button" className="icon-btn xs" aria-label={label} onClick={onClick}>
        {children}
      </button>
    </Tooltip>
  );
}

export function ReadAloud({ threadId, itemId }: { threadId: string; itemId: string }) {
  const voices = useSyncExternalStore(subscribe, voiceCount);
  const reading = useReadAloud((s) => (s.reading && s.reading.itemId === itemId && s.reading.threadId === threadId ? s.reading : null));
  const first = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLSpanElement>(null);
  // Stop and the menu leave when this reply's reading ends: focus that was on them moves to the button that stays
  useEffect(
    () =>
      useReadAloud.subscribe(({ reading: now }) => {
        if (now?.itemId === itemId && now.threadId === threadId) return;
        const held = document.activeElement;
        if (row.current?.contains(held) || held?.closest('.read-aloud-menu')) first.current!.focus();
      }),
    [threadId, itemId],
  );
  if (!voices) return null;
  // one shape in both states, so the button that was pressed stays the same element and keeps the focus
  return (
    <span ref={row} className={reading ? 'read-aloud read-aloud-on' : 'read-aloud'}>
      <Action
        ref={first}
        label={reading ? (reading.paused ? 'Continue reading' : 'Pause reading') : 'Read aloud'}
        onClick={reading ? toggleReadingPause : () => startReading(threadId, itemId)}
      >
        {!reading ? <Volume2 size={15} /> : reading.paused ? <Play size={15} /> : <Pause size={15} />}
      </Action>
      {reading && (
        <>
          <Action label="Stop reading" onClick={stopReading}>
            <Square size={14} />
          </Action>
          <Options />
        </>
      )}
    </span>
  );
}

function Options() {
  const menu = useAnchor<HTMLButtonElement>();
  const rate = useStore((s) => s.prefs.readAloudRate);
  const voice = useStore((s) => s.prefs.readAloudVoice);
  const choose = (prefs: Parameters<typeof setPrefs>[0]) => {
    setPrefs(prefs);
    restartSentence();
  };
  return (
    <>
      <Tooltip label="Speed and voice">
        <button
          ref={menu.ref}
          type="button"
          className="icon-btn xs"
          aria-label="Speed and voice"
          aria-haspopup="menu"
          aria-expanded={menu.open}
          onClick={menu.toggle}
        >
          <Ellipsis size={15} />
        </button>
      </Tooltip>
      <Menu anchor={menu.anchor} open={menu.open} onClose={menu.close} width={220} className="read-aloud-menu">
        <MenuLabel>Speed</MenuLabel>
        {READ_ALOUD_RATES.map((r) => (
          <MenuItem key={r} checked={rate === r} onSelect={() => choose({ readAloudRate: r })}>
            {`${r}\u00d7`}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuLabel>Voice</MenuLabel>
        <MenuItem checked={!voice} onSelect={() => choose({ readAloudVoice: null })}>
          System default
        </MenuItem>
        {window.speechSynthesis.getVoices().map((v) => (
          <MenuItem key={v.voiceURI} checked={voice === v.voiceURI} onSelect={() => choose({ readAloudVoice: v.voiceURI })}>
            {v.name}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
