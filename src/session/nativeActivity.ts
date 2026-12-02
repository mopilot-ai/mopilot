// How a session started outside MoPilot draws its turns' activity (src/components/thread/NativeSessionView.tsx): its agent's way, named by its row's id; kept apart from hostNativeSessions.ts so the sidebar never loads the harness traits.
import { activityUx } from './activityUx';
import { nativeFamily } from '../lib/hostNativeSessions';

/** A session of no known agent draws as Claude Code's do. */
export const nativeActivity = (chatId: string) => activityUx(nativeFamily(chatId) ?? 'claude');
