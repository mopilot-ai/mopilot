// Settings > General > Where new chats start: the last Run on choice, this computer, or one machine.
import { useHostMachines } from '../../../lib/hostMachines';
import { setPrefs, useStore } from '../../../store/core';
import { Row, Select } from './Controls';

const LAST = 'last';

export function NewChatMachineRow() {
  const chosen = useStore((s) => s.prefs.newChatMachine);
  const { machines } = useHostMachines();
  // nothing to choose between without a machine
  if (!machines.length && !chosen) return null;
  const options = [
    { value: LAST, label: 'Last used' },
    { value: 'local', label: 'This computer' },
    ...machines.map((m) => ({ value: m.id, label: m.name })),
  ];
  // a removed machine stays named, so the choice is seen and can be changed
  if (chosen && !options.some((o) => o.value === chosen.id)) options.push({ value: chosen.id, label: chosen.name });
  return (
    <Row title="Where new chats start" desc="For chats without a project. Offline or signed out: this computer.">
      <Select
        value={chosen?.id ?? LAST}
        options={options}
        onChange={(id: string) =>
          setPrefs({ newChatMachine: id === LAST ? null : { id, name: options.find((o) => o.value === id)!.label } })
        }
      />
    </Row>
  );
}
