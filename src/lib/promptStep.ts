// "Previous prompt" and "Next prompt": the action asks the chat's turn rail, which knows where its prompts are.
export const STEP_PROMPT = 'step-prompt';
export interface StepPrompt {
  threadId: string;
  down: boolean;
}

export function stepPrompt(threadId: string | null, down: boolean) {
  if (threadId) window.dispatchEvent(new CustomEvent<StepPrompt>(STEP_PROMPT, { detail: { threadId, down } }));
}
