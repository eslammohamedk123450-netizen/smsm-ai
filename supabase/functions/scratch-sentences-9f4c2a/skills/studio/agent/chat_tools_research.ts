// Research. Nothing registered yet:
// - niche_research (10) runs four searches, up to two 80s model calls, builds a docx and a pptx,
//   uploads both and writes two library rows: a synchronous worst case around 170 seconds, which no
//   chat turn survives. It is the first candidate for the job path and goes in when that path is
//   switched on, not before.
import type { ChatToolSpec } from './chat_tools_spec.ts';

export const RESEARCH: Record<string, ChatToolSpec> = {};
