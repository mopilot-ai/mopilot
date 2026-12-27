// A project's mark wherever the project is named beside an icon, and the sidebar's "Icon and color" panel that sets it.
import { useRef, useState, type ReactNode } from 'react';
import { get, setPrefs, useStore } from '../../store/core';
import { emojiOf, firstGrapheme, projectMarkOf, sharedFolderIds, withProjectMark, type ProjectMark as Mark } from '../../lib/projectMarks';
import { cancelOnEscape, isEnter } from '../../lib/focus';
import { ColorSwatches } from '../pages/settings/ColorSwatches';
import { useFocusWhileOpen } from '../ui/MenuList';
import { Popover } from '../ui/Popover';

/** Decoration only: the project's name is beside it. `fallback` is what shows with no mark set. */
export function ProjectMark({
  ids,
  name,
  fallback = null,
}: {
  ids: readonly (string | null | undefined)[];
  name: string;
  fallback?: ReactNode;
}) {
  const marks = useStore((s) => s.prefs.projectMarks);
  const saved = useStore((s) => s.savedProjects);
  // most people save no mark: then no heading, picker row or search hit walks the projects
  const mark = marks && Object.keys(marks).length ? projectMarkOf(marks, sharedFolderIds(saved, ids)) : null;
  if (!mark) return fallback;
  return (
    <span className={`project-mark ${mark.color ? `tinted conn-color-${mark.color}` : ''}`} aria-hidden="true">
      {mark.emoji ?? firstGrapheme(name).toLocaleUpperCase()}
    </span>
  );
}

export function ProjectMarkPanel({
  id,
  aliases,
  anchor,
  open,
  onClose,
}: {
  id: string;
  aliases: readonly string[];
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Popover anchor={anchor} open={open} onClose={onClose} placement="bottom-start">
      <MarkFields id={id} aliases={aliases} onClose={onClose} />
    </Popover>
  );
}

function MarkFields({ id, aliases, onClose }: { id: string; aliases: readonly string[]; onClose: () => void }) {
  const marks = useStore((s) => s.prefs.projectMarks);
  const mark = projectMarkOf(marks, [id, ...aliases]);
  const [emoji, setEmoji] = useState(mark?.emoji ?? '');
  const save = (next: Mark) => setPrefs({ projectMarks: withProjectMark(get().prefs.projectMarks, id, aliases, next) });
  // what the field shows: an input method writes letters into it on the way to an emoji
  const [text, setText] = useState(emoji);
  const type = (typed: string, composing: boolean) => {
    setText(typed);
    if (composing) return;
    const next = emojiOf(typed.replace(emoji, '') || typed);
    // words are not an emoji: the field goes back to what it had
    if (typed && !next) return setText(emoji);
    setText(next);
    setEmoji(next);
    save({ ...mark, emoji: next || undefined });
  };
  // not autoFocus: the popover is hidden until it is measured. Closing gives the focus back.
  const field = useRef<HTMLInputElement>(null);
  useFocusWhileOpen(field);
  return (
    <div className="menu project-mark-panel" role="dialog" aria-label="Icon and color">
      <input
        ref={field}
        className="rename-input"
        aria-label="Emoji"
        placeholder="Emoji"
        value={text}
        onChange={(e) => type(e.target.value, (e.nativeEvent as InputEvent).isComposing)}
        onCompositionEnd={(e) => type(e.currentTarget.value, false)}
        onKeyDown={(e) => {
          if (isEnter(e)) onClose();
          cancelOnEscape(e, onClose);
        }}
      />
      <ColorSwatches value={mark?.color ?? null} onChange={(color) => save({ ...mark, color: color ?? undefined })} />
    </div>
  );
}
