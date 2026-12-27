// The secrets a sent message gave its agent, by name. The lines that say where their files are belong to the agent and are not shown.
import { Lock } from '../../ui/icons';

export function GivenSecrets({ names }: { names: string[] }) {
  return (
    <div className="user-mentions">
      {names.map((name) => (
        <span key={name} className="mention-chip tab" title="The agent got this secret as a file">
          <Lock size={12} />
          {name}
        </span>
      ))}
    </div>
  );
}
