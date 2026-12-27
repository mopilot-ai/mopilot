// The "Pick a time" dialog of the snooze menu: a date and time, snoozing the chat until then.
import { useState } from 'react';
import { isEnter } from '../../lib/focus';
import { Modal } from '../ui/Modal';
import { threadTitle, useStore } from '../../store/core';
import { pickSnoozeTime, snoozeChat, useSnoozePicker } from '../../session/snoozeActions';
import { MAX_SNOOZE_MS } from '../../../shared/snooze.mjs';

/** A local date and time as a datetime-local input writes it ("2026-12-24T09:00"). */
const asInput = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function SnoozePicker() {
  const chatId = useSnoozePicker((s) => s.chatId);
  return chatId ? <PickerDialog key={chatId} chatId={chatId} /> : null;
}

function PickerDialog({ chatId }: { chatId: string }) {
  const title = useStore((s) => threadTitle(s.threads[chatId], s.chatInitialTitles));
  const now = Date.now();
  const [value, setValue] = useState(() => asInput(Math.ceil((now + 3_600_000) / 900_000) * 900_000));
  const until = value ? new Date(value).getTime() : NaN;
  const ready = Number.isFinite(until) && until > now;
  const close = () => pickSnoozeTime(null);
  return (
    <Modal title="Snooze until" onClose={close}>
      <label className="snooze-field">
        <span className="sr-only">Snooze “{title}” until</span>
        <input
          type="datetime-local"
          autoFocus
          value={value}
          min={asInput(now)}
          max={asInput(now + MAX_SNOOZE_MS)}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (isEnter(e) && ready) void snoozeChat(chatId, until).then((ok) => ok && close());
          }}
        />
      </label>
      <div className="sketch-foot">
        <button type="button" className="btn-pill" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="btn-white"
          disabled={!ready}
          onClick={() => void snoozeChat(chatId, until).then((ok) => ok && close())}
        >
          Snooze
        </button>
      </div>
    </Modal>
  );
}
