// Observable widgets wiring for the production entry test: one per runtime, handed that app's push controller, started and stopped with the app; none when a test says the build carries no widgets.
export function createProductionWidgets(runtime: unknown, push: unknown) {
  if ((globalThis as any).__phoneNoWidgets) return null;
  const widgets = { runtime, push, started: 0, stopped: 0 };
  ((globalThis as any).__phoneWidgets ??= []).push(widgets);
  return {
    start() {
      widgets.started++;
      return () => void widgets.stopped++;
    },
  };
}
