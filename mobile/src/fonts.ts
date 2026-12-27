// The platform faces the phone draws with: the system's monospaced one for diffs, counts and code; its serif, kept for the renderer behind the chat flag.
import { Platform } from 'react-native';

export const monoFamily = () => (Platform.OS === 'ios' ? 'ui-monospace' : 'monospace');

/** A monospaced face by its own name, for a view that finds fonts by name and knows no system design (the native reply). */
export const namedMonoFamily = () => (Platform.OS === 'ios' ? 'Menlo' : 'monospace');

/** The system serif (New York on iOS). */
export const serifFamily = () => (Platform.OS === 'ios' ? 'ui-serif' : 'serif');
