import { Redirect, useLocalSearchParams } from "expo-router";

/**
 * There is no separate task screen any more. The owner's rule is one place: the chat, with the
 * steps inline in the reply. An old link, a bookmark or a notification that still points here
 * lands in the conversation instead of a screen of its own.
 */
export default function TasksRedirect() {
  const { conversationId } = useLocalSearchParams<{ conversationId?: string }>();
  const target = typeof conversationId === "string" && conversationId ? `/chat?conversationId=${conversationId}` : "/chat";
  return <Redirect href={target as never} />;
}
