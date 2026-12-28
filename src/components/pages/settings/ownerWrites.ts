// The one writer of the owner's document on a machine's page: each write sends the whole document, so while one is
// saved every section waits, and a rule and a limit changed one after the other can't take each other back.
import { useState } from 'react';
import { saveOwnerDoc, type OwnerDoc } from '../../../lib/machinePageData';
import { toast } from '../../../store/core';
import { userError } from '../../../../shared/userError.mjs';

export type OwnerWrites = { busy: boolean; write: (edit: (copy: OwnerDoc) => void) => Promise<void> };

/** `doc`: the document as it is now; no control that writes is on without one. `onSaved` gets what main kept. */
export function useOwnerWrites(doc: OwnerDoc | undefined, onSaved: (doc: OwnerDoc) => void): OwnerWrites {
  const [busy, setBusy] = useState(false);
  const write = async (edit: (copy: OwnerDoc) => void) => {
    setBusy(true);
    try {
      onSaved(await saveOwnerDoc(doc!, edit));
    } catch (e) {
      toast(userError(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return { busy, write };
}
