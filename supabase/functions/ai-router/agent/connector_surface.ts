// The connector surface: which apps the account actually has, and what a call may name.
//
// Five decisions used to be made by reading the person's sentence before any model saw it: which app
// the request meant, whether it was a read or a write, whether it named more than one app, whether it
// carried over from the previous turn, and how many records to ask for. Each one was a word list, and
// each one broke the first time he phrased it differently: «عايز أعرف آخر بريد إلكتروني جالي إيه؟ من
// مين؟» opened no mailbox, because the list knew «بريدي» and «البريد» and not the bare «بريد». The fix
// that shipped added the word, which is a template: the next phrasing fails the same way.
//
// What decides now is one fact and one name. The fact is which apps this account has connected, read
// from the connection state, which is true whatever language he writes in. The name is the tool the
// model chooses: read or write is the tool's own name, more than one app is read_multiple, and the
// count is a field on the tool. Nothing in this file reads the sentence.
//
// The two things it does enforce are the checks a model's own choice still needs: a call may only name
// an app this account has, and it may not name more apps than one turn can read.

import { parseComposioToolkit, type ComposioToolkitKey } from "../../_shared/composio.ts";

export interface ConnectorSurface {
  /** The apps this account has connected, in a stable order. Empty means the connector tools are off. */
  toolkits: ComposioToolkitKey[];
  read: boolean;
  readMultiple: boolean;
  write: boolean;
}

/** What the surface carries, from the account's own connections and nothing else. */
export function connectorSurface(connectedToolkits: readonly string[]): ConnectorSurface {
  const toolkits: ComposioToolkitKey[] = [];
  for (const raw of connectedToolkits) {
    const toolkit = parseComposioToolkit(raw);
    // GitHub is reached through our own app and its named skills, never through the vendor's
    // natural-language connector, so it is not a surface here even when the account has it.
    if (!toolkit || toolkit === "github" || toolkit === "googlecalendar") continue;
    if (!toolkits.includes(toolkit)) toolkits.push(toolkit);
  }
  return { toolkits, read: toolkits.length > 0, readMultiple: toolkits.length > 1, write: toolkits.length > 0 };
}

/** How many apps one multi-read may name. One is a read; more than three is a planner guessing. */
export const MAX_MULTI_READ_TOOLKITS = 3;

export type ConnectorCall =
  | { ok: true; toolkits: ComposioToolkitKey[] }
  | { ok: false; reason: "no_app_connected" | "not_connected" | "unknown_toolkit" | "too_few" | "too_many"; reply: string };

/**
 * The apps a call named, checked against the ones the account has.
 *
 * A model that names an app this account does not have is not an error to throw: the loop answers it
 * with the list that does exist, so the next step can choose a real one. The sentence it answers with
 * is his, not a status code.
 */
export function connectorCallToolkits(
  input: unknown,
  surface: ConnectorSurface,
  options: { multiple?: boolean } = {},
): ConnectorCall {
  if (surface.toolkits.length === 0) {
    return { ok: false, reason: "no_app_connected", reply: "مفيش تطبيق متوصل بحسابك دلوقتي، فمقدرتش أقرا من حاجة." };
  }
  const record = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const raw = options.multiple
    ? (Array.isArray(record.toolkits) ? record.toolkits : typeof record.toolkit === "string" ? [record.toolkit] : [])
    : [record.toolkit];
  const named: ComposioToolkitKey[] = [];
  for (const value of raw) {
    const toolkit = typeof value === "string" ? parseComposioToolkit(value) : null;
    if (!toolkit) return { ok: false, reason: "unknown_toolkit", reply: `مش عارف التطبيق «${String(value)}». المتوصل عندك دلوقتي: ${listApps(surface)}.` };
    if (!surface.toolkits.includes(toolkit)) {
      return { ok: false, reason: "not_connected", reply: `${appName(toolkit)} مش متوصل بحسابك. المتوصل عندك دلوقتي: ${listApps(surface)}.` };
    }
    if (!named.includes(toolkit)) named.push(toolkit);
  }
  if (options.multiple && named.length < 2) {
    return { ok: false, reason: "too_few", reply: "القراءة من أكتر من تطبيق محتاجة تطبيقين على الأقل. قوللي التطبيقين وأنا أقرا منهم." };
  }
  if (named.length > MAX_MULTI_READ_TOOLKITS) {
    return { ok: false, reason: "too_many", reply: `أقدر أقرا من ${MAX_MULTI_READ_TOOLKITS} تطبيقات في المرة الواحدة. اختار ${MAX_MULTI_READ_TOOLKITS} بس.` };
  }
  return { ok: true, toolkits: named };
}

/** The apps on the surface, in his words, for a sentence that tells him what is actually there. */
export function listApps(surface: ConnectorSurface): string {
  return surface.toolkits.map(appName).join("، ");
}

export function appName(toolkit: ComposioToolkitKey): string {
  switch (toolkit) {
    case "gmail": return "جيميل";
    case "googledrive": return "درايف";
    case "github": return "جيت هاب";
    case "googlecalendar": return "الكالندر";
    default: return String(toolkit);
  }
}

/**
 * The line a connector tool's description carries, so the model chooses from what exists rather than
 * from what it remembers about the product.
 */
export function connectorToolNote(surface: ConnectorSurface): string {
  if (surface.toolkits.length === 0) return "مفيش تطبيق متوصل بحسابه دلوقتي، فمتستخدموش.";
  return `التطبيقات المتوصلة بحسابه دلوقتي: ${listApps(surface)}. متطلبش غيرهم.`;
}
