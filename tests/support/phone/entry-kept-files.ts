// Native kept-file factory stub for the phone's production bootstrap contract.
export const keepFilesOn = () => (globalThis as any).__phoneKeepFiles === true;
export const createProductionKeptFiles = () => ({ fixture: 'native kept files' });
