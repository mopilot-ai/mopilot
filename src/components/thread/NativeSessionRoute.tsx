// The route of a session started outside MoPilot (flag `hosts.nativeSessions`): its read-only view (NativeSessionView.tsx), loaded when one is first opened, and nothing while native sessions are not shown (the flag off, Host closed).
import { lazy, Suspense } from 'react';
import { useNativeSessionsOn } from '../../lib/hostNativeSessions';
import type { Route } from '../../store/route';

const NativeSessionView = lazy(() => import('./NativeSessionView').then((m) => ({ default: m.NativeSessionView })));

export function NativeSessionRoute({ route }: { route: Route }) {
  const on = useNativeSessionsOn();
  if (route.name !== 'native' || !on) return null;
  return (
    <Suspense fallback={<div className="thread-empty">Loading…</div>}>
      <NativeSessionView
        key={`${route.machineId}\n${route.chatId}`}
        machineId={route.machineId}
        chatId={route.chatId}
        title={route.title}
      />
    </Suspense>
  );
}
