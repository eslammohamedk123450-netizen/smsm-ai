// Generation and design. Nothing registered:
// - website is already served inside the chat by build_website in bridge.ts, with the price quoted,
//   a consent gate, a 100s abort and the preview card. A registry entry would charge 10 credits
//   unasked, so it would be strictly worse than what already exists.
// - infographic and logo_svg are client-side tools: the browser renders the chart or the SVG in the
//   tool page's decorate(), so a model-runner entry would return raw JSON or SVG into the bubble.
import type { ChatToolSpec } from './chat_tools_spec.ts';

export const DESIGN: Record<string, ChatToolSpec> = {};
