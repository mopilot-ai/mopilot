// The name of the model in use: the computer's own word for it, or one read from its id when the list no longer has it (retired, or not for this login). The model button stays then: it is the way to another one.
import { modelLabel } from '../../../shared/modelLabels.mjs';

export const modelName = (models: readonly { id: string; label: string }[], id: string | null | undefined): string | null =>
  id ? (models.find((m) => m.id === id)?.label ?? modelLabel(id)) : null;
