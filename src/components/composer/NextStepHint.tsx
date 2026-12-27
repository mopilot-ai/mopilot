// The "Tab" button beside a suggested next message in the composer: a click takes it, as the key does.
export function NextStepHint({ step, onTake }: { step: string | null; onTake: (step: string) => void }) {
  if (!step) return null;
  return (
    <div className="next-step">
      <button type="button" className="next-step-take" aria-label="Use the suggested message" title={step} onClick={() => onTake(step)}>
        Tab
      </button>
    </div>
  );
}
