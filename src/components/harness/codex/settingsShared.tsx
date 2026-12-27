// Retry presentation shared by Codex settings sections after a failed read.
import { useState } from 'react';

/** A read that failed, said with Retry where its list would be, instead of an empty list or "off". */
export function LoadFailed({ what, error, retry }: { what: string; error: string; retry: () => void }) {
  // a read that fails again leaves the same words: the button shows that it read
  const [busy, setBusy] = useState(false);
  const press = () => {
    setBusy(true);
    setTimeout(() => setBusy(false), 800);
    retry();
  };
  return (
    <div className="config-warning" role="alert">
      Couldn't {what}: {error}{' '}
      <button className="btn-pill soft" disabled={busy} onClick={press}>
        {busy ? 'Retrying…' : 'Retry'}
      </button>
    </div>
  );
}
