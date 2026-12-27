// Types of questionText.mjs: a question's words with its inline marks read.
export type QuestionPart = string | { code: string } | { mark: 'strong' | 'em' | 'del'; parts: QuestionPart[] };
export function questionParts(text: string): QuestionPart[];
export function plainQuestion(text: string): string;
