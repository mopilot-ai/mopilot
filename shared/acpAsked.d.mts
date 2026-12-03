// Types of shared/acpAsked.mjs.
import type { AskedQuestion } from './hostAsked.mjs';
import type { AcpAnswer, AcpForm } from './acpForm.mjs';
export function formAsked(form: AcpForm): AskedQuestion[] | null;
export function formAskedAnswer(form: AcpForm, answer: unknown): AcpAnswer;
