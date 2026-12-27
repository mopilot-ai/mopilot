// "Clone a repository", the window's side: what its dialog opens with, and what happens with the folder it makes.
import { create } from 'zustand';

export interface CloneRequest {
  /** the address already in the field */
  source?: string;
  /** the project is saved: go on here instead of on the new-chat page */
  then?: () => void;
}

export const useCloneDialog = create<{ request: CloneRequest | null }>(() => ({ request: null }));
export const openClone = (request: CloneRequest = {}) => useCloneDialog.setState({ request });
export const closeClone = () => useCloneDialog.setState({ request: null });
