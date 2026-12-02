// A basic harness's "Default model" row in Settings: one select of the models it offers new chats (the working providers'
// for a harness that connects providers), writing the same default the composer's model picker does for new chats
// (session/acpControls chooseBasicConfig). A harness that declares no model choice lists the models it names, read only.
import { selectValues } from '../../../../shared/acpMode.mjs';
import { modelLabel } from '../../../harness/modelLabel';
import { ignoring } from '../../../lib/ignored';
import { chooseBasicConfig, useBasicSelection } from '../../../session/acpControls';
import type { BasicHarness } from '../../../session/harness/acp';
import { useProviderModels } from '../../../session/harness/providerModels';
import { Row, Select } from '../../pages/settings/Controls';

/** A model's name in a select: its harness's own prefix gone, Free as a suffix when its data says so. */
const text = (name: string, harness: string, free?: boolean) => {
  const l = modelLabel(name, harness, free);
  return l.free ? `${l.name} · Free` : l.name;
};

export function DefaultModel({ h }: { h: BasicHarness }) {
  const sel = useBasicSelection(null, h.id);
  const known = useProviderModels(h.id);
  const model = sel.options.find((o) => o.category === 'model' && o.type === 'select');
  if (model) {
    // one model listed under two groups is one choice
    const options: { value: string; label: string }[] = [];
    for (const v of selectValues(model)) {
      const value = String(v.value);
      if (!options.some((o) => o.value === value)) options.push({ value, label: text(v.name || value, h.label, known.get(value)?.free) });
    }
    return (
      <Row title="Default model">
        <Select
          value={String(model.currentValue ?? '')}
          width={220}
          options={options}
          onChange={(v) => void chooseBasicConfig(null, h.id, sel, model.id, v).catch(ignoring(`choose a ${h.label} default model`))}
        />
      </Row>
    );
  }
  const named = (h.catalog?.models?.availableModels ?? []).map((m) => text(m.name || m.modelId, h.label));
  return <Row title="Default model" desc={named.length ? [...new Set(named)].join(', ') : 'Listed after its first chat'} />;
}
