// Rows a bot's Settings tab shares with MoPilot's own Settings pages: a text row saved the moment it is left or Enter is pressed (the old words come back when the change is refused), and a row's button that stays put while its call runs.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Row } from '../pages/settings/Controls';
import { cancelOnEscape, imeComposing, isEnter } from '../../lib/focus';

/** `onSave` rejects when main refuses (it has said why); the field then shows what the bot has. */
export function TextRow({
  title,
  desc,
  value,
  onSave,
  required = false,
  placeholder,
  max,
}: {
  title: string;
  desc?: ReactNode;
  value: string;
  onSave: (next: string) => Promise<unknown>;
  required?: boolean;
  placeholder?: string;
  max?: number;
}) {
  const [draft, setDraft] = useState(value);
  // the words being saved, so Enter followed by leaving the field saves once
  const saving = useRef<string | null>(null);
  // a field being typed in is not overwritten when the bot's record changes meanwhile
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setDraft(value);
  }, [value]);
  const commit = () => {
    const next = draft.trim();
    if (next === value || (required && !next) || saving.current === next) {
      if (next !== value && saving.current !== next) setDraft(value);
      return;
    }
    saving.current = next;
    onSave(next)
      .catch(() => setDraft(value))
      .finally(() => {
        saving.current = null;
      });
  };
  return (
    <Row title={title} desc={desc}>
      <input
        className="text-input slim wide"
        aria-label={title}
        placeholder={placeholder}
        maxLength={max}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => {
          editing.current = true;
        }}
        onBlur={() => {
          editing.current = false;
          commit();
        }}
        onKeyDown={(e) => {
          if (imeComposing(e)) return;
          if (isEnter(e)) commit();
          else cancelOnEscape(e, () => setDraft(value));
        }}
      />
    </Row>
  );
}
