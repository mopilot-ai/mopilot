// The first-run card over Control this Mac while no device was ever paired: what connecting one gives, in three lines, with Get started and Later; Later, or Get started once pairing opens, puts it away for good.
import { putConnectIntroAway, useConnectIntroSeen } from '../../../lib/phoneEntry';

const BENEFITS = ['Pick up where you left off', 'Start something new', 'Stay in the loop'];

/** `computers`: another computer can be added too (pairing by code). */
export function ConnectIntro({ computers, onStart }: { computers: boolean; onStart: () => void }) {
  if (useConnectIntroSeen()) return null;
  return (
    <section className="connect-intro" aria-label="Connect a device to this Mac">
      <h3>Connect a device to this Mac</h3>
      <p>Continue your chats from your phone{computers ? ' or another computer' : ''}.</p>
      <ul>
        {BENEFITS.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="connect-intro-actions">
        <button type="button" className="btn-pill primary" onClick={onStart}>
          Get started
        </button>
        <button type="button" className="btn-pill soft" onClick={putConnectIntroAway}>
          Later
        </button>
      </div>
    </section>
  );
}
