// The import dialog's "Into": which browser profile gets the cookies and passwords. Drawn only while there are named profiles.
import { useEffect, useState, type MutableRefObject } from 'react';
import { DEFAULT_NAME, DEFAULT_PROFILE } from '../../../shared/browserProfiles.mjs';
import { useBrowserProfiles } from '../../store/browserProfiles';

/** What the import call adds for the chosen profile: nothing for Default. */
export const intoRequest = (profile: string): { profile?: string } => (profile === DEFAULT_PROFILE ? {} : { profile });

export function BrowserImportInto({ target, disabled }: { target: MutableRefObject<string>; disabled: boolean }) {
  const { supported, profiles } = useBrowserProfiles();
  const [chosen, setChosen] = useState<string>(DEFAULT_PROFILE);
  // a profile deleted while the dialog is open stays chosen: main refuses it, so nothing lands in Default instead
  const gone = chosen !== DEFAULT_PROFILE && !profiles.some((p) => p.id === chosen);
  useEffect(() => {
    target.current = chosen;
  }, [target, chosen]);
  if (!supported || (!profiles.length && !gone)) return null;
  return (
    <label className="import-from">
      <span>Into</span>
      <select aria-label="Into" value={chosen} disabled={disabled} onChange={(e) => setChosen(e.target.value)}>
        <option value={DEFAULT_PROFILE}>{DEFAULT_NAME}</option>
        {profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        {gone && <option value={chosen}>Deleted profile</option>}
      </select>
    </label>
  );
}
