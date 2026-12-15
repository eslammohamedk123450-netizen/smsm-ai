// Documents and files: word, pdf, excel, presentation. Every one of them builds a file and meters in
// its own function, and the chat drops files[] today, so each stays on its own page until the job
// path carries files back. Not registered.
import type { ChatToolSpec } from './chat_tools_spec.ts';

export const DOCUMENTS: Record<string, ChatToolSpec> = {};
