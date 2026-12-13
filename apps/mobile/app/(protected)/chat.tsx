import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TouchableOpacity, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { PremiumText as Text } from "../../src/components/ui/PremiumText";
import { AppLogo } from "../../src/components/ui/AppLogo";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter, type ErrorBoundaryProps } from "expo-router";
import { useAuth } from "../../src/features/auth/auth-provider";
import { useSulyTheme } from "../../src/theme/ThemeProvider";
import { useAppLocale } from "../../src/theme/LocaleProvider";
import type { ThemePalette } from "../../src/theme/colors";
import { chatService, type ChatMessage } from "../../src/features/chat/chat-service";
import { retryFailureNotice } from "../../src/features/chat/retry-failure";
import { noticeFor, sendFailureNotice } from "../../src/features/chat/send-failure";
import { AttachmentUploadError, attachmentUploadFailedNotice } from "../../src/features/chat/upload-failure";
import { getStudioIntent } from "../../src/features/chat/image-generation";
import { chatStreamManager } from "../../src/features/chat/chat-stream-manager";
import { approvalObject, approvalToRaise, confirmSentence, type ServerApproval } from "../../src/features/chat/approval-card";
import { runOnce } from "../../src/features/chat/submission-guard";
import { answerMissingAfterReload, localAnswerMessage } from "../../src/features/chat/answer-notice";
import { ChatComposer, type ChatAttachment, type ChatComposerHandle } from "../../src/features/chat/components/ChatComposer";
import { MessageBubble, type MessageFeedback } from "../../src/features/chat/components/MessageBubble";
import { StepsPanel } from "../../src/features/chat/components/StepsPanel";
import { noteStep, type StepLine } from "../../src/features/chat/step-list";
import { StreamingStatus } from "../../src/features/chat/components/StreamingStatus";
import { uploadMediaFile } from "../../src/features/media/media-service";
import { logFrictionEvent } from "../../src/features/telemetry/friction";
import { BottomSheet } from "../../src/components/ui/BottomSheet";
import { useToast } from "../../src/components/ui/Toast";
import { supabase } from "../../src/lib/supabase/client";
import { integrationService, type ToolkitStatus } from "../../src/features/integrations/integration-service";
import { randomUUID } from "expo-crypto";
import { AgentExecutionCard } from "../../src/features/chat/components/AgentExecutionCard";
import { listConversationAgentProgress, type ChatAgentProgress } from "../../src/features/brain/task-service";

const BASIC_CHAT_ONLY = true;
const STREAMING_ID = "local-streaming-assistant";


export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  return (
    <SafeAreaView style={styles.safe}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 14 }}>
        <Ionicons name="alert-circle-outline" size={42} color={colors.error} />
        <Text style={{ color: colors.textPrimary, fontSize: 19, fontWeight: "700", textAlign: "center" }}>
          {isArabic ? "تعذّر فتح المحادثة" : "Could not open chat"}
        </Text>
        <Text selectable style={{ color: colors.textSecondary, textAlign: "center", lineHeight: 22 }}>
          {error.message || (isArabic ? "حدث خطأ غير متوقع أثناء تجهيز الشاشة." : "An unexpected error occurred while preparing the screen.")}
        </Text>
        <Pressable onPress={() => void retry()} style={{ backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 22, paddingVertical: 12 }}>
          <Text style={{ color: colors.onPrimary, fontWeight: "700" }}>{isArabic ? "إعادة المحاولة" : "Retry"}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

type DisplayMessage = ChatMessage & {
  responseVariants?: Array<{ id: string; content: string }>;
  responseIndex?: number;
  responseOwnerId?: string;
};

function buildDisplayMessages(source: ChatMessage[], selectedByUser: Record<string, number>): DisplayMessage[] {
  const result: DisplayMessage[] = [];
  let index = 0;
  while (index < source.length) {
    const current = source[index];
    if (current.role !== "user") { result.push(current); index += 1; continue; }
    result.push(current);
    let next = index + 1;
    while (next < source.length && source[next].role === "assistant") next += 1;
    const variants = source.slice(index + 1, next).filter((message) => message.role === "assistant");
    if (variants.length) {
      const selected = Math.min(variants.length - 1, Math.max(0, selectedByUser[current.id] ?? variants.length - 1));
      const active = variants[selected];
      result.push({ ...active, responseVariants: variants.map((variant) => ({ id: variant.id, content: variant.content })), responseIndex: selected, responseOwnerId: current.id });
    }
    index = next;
  }
  return result;
}

type RequestedConnectorTask = { toolkit: ToolkitStatus["toolkit"]; intent: "read" | "write" };
type ConnectorWriteApproval = { requestId: string; originalText: string };

function requestedConnectorTask(text: string): RequestedConnectorTask | null {
  const read = /\b(show|search|find|list|get|read|summari[sz]e|check|review|fetch|open|look up|what|which|who|when|latest|recent|name|size|files?)\b|ابحث|دور|هات|جيب|اعرض|أظهر|اظهر|اقرأ|لخص|لخّص|راجع|افحص|تحقق|وريني|شوف|استخرج|آخر|اخر|وصلني|وصلتني|وصل|رسالة|رسائل|محتوى|مين|اسم|حجم|أسماء|اسماء|عدد|ملفات|موجودة|الموجودة/iu.test(text);
  const write = /\b(send|forward|reply|create|update|edit|delete|remove|write|commit|push|merge|star|unstar|invite|upload|share|move|rename|archive|label|schedule|copy|close|reopen|comment|fork|publish)\b|ابعت|ابعث|أرسل|ارسل|اكتب|انشئ|أنشئ|عدّل|عدل|احذف|امسح|ارفع|شارك|غيّر|غير|انقل|ادمج|حوّل|حول|أرشف|ارشف|انسخ|صنّف|صنف|انشر|اعمل.*(?:issue|رسالة|ملف)/iu.test(text);
  if (!read && !write) return null;
  const intent = write ? "write" : "read";
  const toolkits = [
    /\b(gmail|google mail|inbox|email|e-mail)\b|جيميل|جى ميل|بريدي|البريد|إيميلي|ايميلي|إيميل|ايميل|الايميل|الإيميل|رسائلي/iu.test(text) ? "gmail" : null,
    /\b(google drive|googledrive|drive|my drive)\b|جوجل درايف|غوغل درايف|درايف|ملفاتي على جوجل/iu.test(text) ? "googledrive" : null,
    /\b(github|git hub|repository|repo|pull request|issue)\b|جيت هاب|مستودع(?:ي|ات)?|ريبو|طلبات السحب/iu.test(text) ? "github" : null,
  ].filter((toolkit): toolkit is ToolkitStatus["toolkit"] => toolkit !== null);
  return toolkits.length === 1 ? { toolkit: toolkits[0], intent } : null;
}

export default function ChatPage() {
  const { colors } = useSulyTheme();
  const { isArabic } = useAppLocale();
  const styles = useMemo(() => createStyles(colors, isArabic), [colors, isArabic]);
  const { user } = useAuth();
  const { show } = useToast();
  const router = useRouter();
  const params = useLocalSearchParams<{ conversationId?: string | string[]; projectId?: string | string[] }>();
  const routeConversationId = Array.isArray(params.conversationId) ? params.conversationId[0] : params.conversationId;
  const routeProjectId = Array.isArray(params.projectId) ? params.projectId[0] : params.projectId;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [agentProgress, setAgentProgress] = useState<ChatAgentProgress[]>([]);
  const [activeTaskMessageId, setActiveTaskMessageId] = useState<string | null>(null);
  const [cancelPendingMessageId, setCancelPendingMessageId] = useState<string | null>(null);
  const [responseIndexByUser, setResponseIndexByUser] = useState<Record<string, number>>({});
  const [conversationId, setConversationId] = useState<string | null>(routeConversationId || null);
  const [isSending, setIsSending] = useState(false);
  const [activeTaskLabel, setActiveTaskLabel] = useState<string | null>(null);
  const [steps, setSteps] = useState<StepLine[]>([]);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);
  const [isLoading, setIsLoading] = useState(Boolean(routeConversationId));
  const [error, setError] = useState<string | null>(null);
  const [retryFailure, setRetryFailure] = useState<{ conversationId: string; userMessageId: string } | null>(null);
  const [feedbackByMessage, setFeedbackByMessage] = useState<Record<string, MessageFeedback>>({});
  const [connectorApproval, setConnectorApproval] = useState<{ content: string; toolkit: ToolkitStatus["toolkit"]; intent: "read" | "write"; connected: boolean; accountExists: boolean; disabled: boolean; writeApproval: ConnectorWriteApproval | null } | null>(null);
  // The server's own preview of a write it stopped before running. Nothing on
  // this card is rebuilt on the client: every row is the payload the server
  // said it was about to send.
  const [serverApproval, setServerApproval] = useState<{ card: ServerApproval; userMessageId: string | null } | null>(null);
  // The server's closing payload can arrive twice for one turn: once on the stream the send opened,
  // and once on the snapshot the screen reads. The same request raises the card once.
  const raisedApprovalRequestIdRef = useRef<string | null>(null);
  const raiseApprovalFromDone = useCallback((info: unknown, userMessageId: string | null) => {
    const raise = approvalToRaise(info, userMessageId);
    if (!raise) return;
    if (raisedApprovalRequestIdRef.current === raise.card.requestId) return;
    raisedApprovalRequestIdRef.current = raise.card.requestId;
    setServerApproval(raise);
  }, []);
  // A destructive action gets its own step, naming the object back, rather than
  // a checkbox on the write card.
  const [destructiveConfirm, setDestructiveConfirm] = useState<{ card: ServerApproval; userMessageId: string | null } | null>(null);
  const lastUserMessageIdRef = useRef<string | null>(null);
  const composerRef = useRef<ChatComposerHandle>(null);
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const isNearBottomRef = useRef(true);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const lock = useRef(false);
  const preflightLock = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  // The turn's request id, so a failure the client decides alone can still be joined to its turn
  // (suly_friction_events.request_id). The server knows it; before this the screen did not.
  const requestIdRef = useRef<string | null>(null);
  const cancelAgentExecution = useCallback((userMessageId: string) => {
    if (!abortRef.current) return;
    setCancelPendingMessageId(userMessageId);
    abortRef.current.abort();
  }, []);
  const internalConversationTransitionRef = useRef<string | null>(null);
  const optimisticMessageIdRef = useRef<string | null>(null);
  const streamedTextRef = useRef("");
  const displayMessages = useMemo(() => buildDisplayMessages(messages, responseIndexByUser), [messages, responseIndexByUser]);
  const hasActiveAgentExecution = agentProgress.some((progress) => !["completed", "failed", "cancelled"].includes(progress.status));



  useEffect(() => {
    let active = true;
    if (routeConversationId && internalConversationTransitionRef.current === routeConversationId) {
      internalConversationTransitionRef.current = null;
      setConversationId(routeConversationId);
      return () => { active = false; };
    }
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    setConversationId(routeConversationId || null);
    setMessages([]);
    setAgentProgress([]);
    setActiveTaskMessageId(null);
    setCancelPendingMessageId(null);
    setResponseIndexByUser({});
    setFeedbackByMessage({});
    setError(null);
    setRetryFailure(null);
    if (!routeConversationId) {
      setIsLoading(false);
      return () => { active = false; };
    }
    setIsLoading(true);
    void chatService.getMessages(routeConversationId).then(async (saved) => {
      if (!active) return;
      setMessages(saved);
      try { const feedback = await chatService.getMessageFeedback(saved.map((message) => message.id)); if (active) setFeedbackByMessage(feedback); } catch { /* feedback is optional to rendering */ }
    }).catch((cause) => {
      if (active) setError(noticeFor(cause, isArabic, { ar: "تعذر تحميل المحادثة.", en: "Could not load conversation." }));
    }).finally(() => {
      if (active) setIsLoading(false);
    });
    return () => { active = false; };
  }, [routeConversationId]);

  useEffect(() => {
    if (messages.length && isNearBottomRef.current) {
      requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
    }
  }, [messages.length]);

  const handleMessageScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const nearBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 96;
    isNearBottomRef.current = nearBottom;
    setShowScrollToBottom(!nearBottom);
  }, []);

  const scrollToLatestMessage = useCallback(() => {
    isNearBottomRef.current = true;
    setShowScrollToBottom(false);
    listRef.current?.scrollToEnd({ animated: true });
  }, []);

  const handleMessageContentSizeChange = useCallback(() => {
    if (isNearBottomRef.current) {
      requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: true }));
    }
  }, []);

  const reloadMessages = useCallback(async (id: string) => {
    const saved = await chatService.getMessages(id);
    setMessages(saved);
    try { setFeedbackByMessage(await chatService.getMessageFeedback(saved.map((message) => message.id))); } catch { setFeedbackByMessage({}); }
    return saved;
  }, []);

  // An answer that was shown and not stored must not disappear on the next load. The answer the
  // person just read stays on screen with one line saying it was not saved.
  const keepAnswerIfUnsaved = useCallback((saved: ChatMessage[], userMessageId: string | null, conversationKey: string, text: string) => {
    if (!answerMissingAfterReload(saved, userMessageId, text)) return;
    const kept = localAnswerMessage({
      id: `unsaved-${userMessageId ?? Date.now()}`,
      conversationId: conversationKey,
      content: text,
      reason: "not_saved",
    });
    if (kept) setMessages((current) => [...current.filter((item) => item.id !== STREAMING_ID && item.id !== kept.id), kept]);
  }, []);

  useEffect(() => {
    if (BASIC_CHAT_ONLY || !conversationId) { setAgentProgress([]); setActiveTaskMessageId(null); setCancelPendingMessageId(null); return; }
    let active = true;
    const refresh = async () => {
      try {
        const progress = await listConversationAgentProgress(conversationId);
        if (active) {
          setAgentProgress(progress);
          const terminalIds = new Set(progress.filter((item) => ["completed", "failed", "cancelled"].includes(item.status)).map((item) => item.userMessageId));
          if (terminalIds.size) setCancelPendingMessageId((current) => current && terminalIds.has(current) ? null : current);
        }
      } catch {
        // Keep the last owner-visible snapshot during transient network failures.
      }
    };
    void refresh();
    if (isSending || hasActiveAgentExecution) {
      const interval = setInterval(() => { void refresh(); }, 2000);
      return () => { active = false; clearInterval(interval); };
    }
    return () => { active = false; };
  }, [conversationId, isSending, hasActiveAgentExecution]);

  useEffect(() => {
    if (!conversationId) return;
    return chatStreamManager.subscribe(conversationId, (snapshot) => {
      streamedTextRef.current = snapshot.text;
      setIsSending(snapshot.active);
      setActiveTaskLabel(snapshot.taskLabel);
      if (snapshot.text) {
        setMessages((current) => {
          const existing = current.find((item) => item.id === STREAMING_ID);
          if (existing) return current.map((item) => item.id === STREAMING_ID ? { ...item, content: snapshot.text, status: snapshot.active ? "streaming" : "sent" } : item);
          return [...current, { id: STREAMING_ID, conversationId, role: "assistant", content: snapshot.text, createdAt: new Date().toISOString(), modelId: null, status: snapshot.active ? "streaming" : "sent" }];
        });
      }
      if (!snapshot.active) {
        // A stream that finished while the screen was elsewhere lands here, and so does its closing
        // payload: a turn that stopped for an approval still has to ask, whatever screen was open.
        raiseApprovalFromDone(snapshot.done, lastUserMessageIdRef.current);
        // If the conversation came back without the answer, it was shown and not stored, and it
        // stays on screen too.
        void reloadMessages(conversationId)
          .then((saved) => keepAnswerIfUnsaved(saved, lastUserMessageIdRef.current, conversationId, snapshot.text))
          .catch(() => undefined);
        if (snapshot.error && !snapshot.error.includes("أُلغي")) setError(snapshot.error);
      }
    });
  }, [conversationId, reloadMessages]);

  const sendText = async (content: string, attachment?: ChatAttachment, writeApproval?: ConnectorWriteApproval) => {
    await runOnce(lock, async () => {
      if (!user || (!content.trim() && !attachment)) return;
      const studioIntent = getStudioIntent(content);
      const optimisticMessageId = `optimistic-${Date.now()}`;
      optimisticMessageIdRef.current = optimisticMessageId;
      setMessages((current) => [...current, {
        id: optimisticMessageId,
        conversationId: conversationId ?? "pending",
        role: "user",
        content: content.trim() || (attachment?.kind === "image" ? isArabic ? "حلّل الصورة المرفقة من فضلك." : "Please analyze the attached image." : isArabic ? "اقرأ المرفق وأجب عنه من فضلك." : "Please read the attachment and respond."),
        createdAt: new Date().toISOString(),
        modelId: null,
        status: "sent",
      }]);
      setError(null);
      setRetryFailure(null);
      
      setActiveTaskMessageId(null);
      setCancelPendingMessageId(null);
      setIsSending(true); setSteps([]);
      setActiveTaskLabel(studioIntent ? isArabic ? "تجهيز بطاقة الاستوديو…" : "Preparing Studio card…" : isArabic ? "جارٍ الرد على رسالتك…" : "Responding to your message…");
      void logFrictionEvent({ eventKind: "task_start", screenKey: "chat", featureKey: "chat", stepKey: "send_message", conversationId });
      const controller = new AbortController();
      abortRef.current = controller;
      let id = conversationId;
      let createdConversationId: string | null = null;
      let savedUserMessage = false;
      let savedUserMessageId: string | null = null;
      let streamCompleted = false;
      try {
        if (!id) {
          const conversation = await chatService.createConversation(isArabic ? "محادثة جديدة" : "New Conversation", routeProjectId || null);
          id = conversation.id;
          createdConversationId = conversation.id;
          setConversationId(id);
          internalConversationTransitionRef.current = id;
          // Update the current route params without replacing/remounting the chat screen.
          // The active message list and in-flight stream must survive first-send navigation.
          router.setParams({ conversationId: id });
        }
        const conversationKey = id;
        streamedTextRef.current = "";
        let uploadedAsset: Awaited<ReturnType<typeof uploadMediaFile>> | undefined;
        if (attachment) {
          setIsUploadingAttachment(true);
          try {
            uploadedAsset = await uploadMediaFile({ picked: attachment, featureKey: "chat", conversationId: conversationKey });
          } catch (cause) {
            // The banner shows this sentence and nothing else. The upload's own words belong to the
            // gateway: they are English, and they name machinery the person cannot act on.
            void logFrictionEvent({ eventKind: "action_failed", screenKey: "chat", featureKey: "chat", stepKey: "attachment_upload_failed", errorCode: "attachment_upload_failed", conversationId });
            throw new AttachmentUploadError(attachmentUploadFailedNotice(attachment.part?.name, cause, isArabic), cause);
          } finally { setIsUploadingAttachment(false); }
        }
        await chatService.sendMessage({
          conversationId: conversationKey,
          content,
          modelProfileKey: "auto",
          executionMode: "auto",
          writeApproval,
          mediaAsset: uploadedAsset,
          signal: controller.signal,
          onRequestId(requestId) {
            requestIdRef.current = requestId;
          },
          async onUserSaved(message) {
            setActiveTaskMessageId(message.id);
            savedUserMessage = true;
            savedUserMessageId = message.id;
            lastUserMessageIdRef.current = message.id;
            setMessages((current) => [...current.filter((item) => item.id !== STREAMING_ID && item.id !== optimisticMessageId), message]);
          },
          onChunk(text) {
            streamedTextRef.current += text;
            setMessages((current) => {
              const existing = current.find((item) => item.id === STREAMING_ID);
              if (existing) return current.map((item) => item.id === STREAMING_ID ? { ...item, content: item.content + text } : item);
              const assistant: ChatMessage = { id: STREAMING_ID, conversationId: conversationKey, role: "assistant", content: text, createdAt: new Date().toISOString(), modelId: null, status: "streaming" };
              return [...current, assistant];
            });
          },
          onTaskUpdate(task) {
            setSteps((current) => noteStep(current, task));
            if (task.status === "running") setActiveTaskLabel(isArabic ? `جاري ${task.task}…` : `${task.task}…`);
            else if (task.status === "completed") setActiveTaskLabel(isArabic ? `تم ${task.task}` : `${task.task} completed`);
            else if (task.status === "failed") setActiveTaskLabel(isArabic ? `تعذر ${task.task}` : `${task.task} failed`);
          },
          onDone(info) {
            raiseApprovalFromDone(info, lastUserMessageIdRef.current);
          },
        });
        streamCompleted = true;
        const savedAfterTurn = await reloadMessages(conversationKey);
        keepAnswerIfUnsaved(savedAfterTurn, savedUserMessageId, conversationKey, streamedTextRef.current);
      } catch (cause) {
        if (!savedUserMessage) {
          setMessages((current) => current.filter((item) => item.id !== optimisticMessageId));
          if (createdConversationId) {
            try { await chatService.deleteConversation(createdConversationId); } catch { /* best-effort cleanup of an unsent draft */ }
            setConversationId(null);
            router.setParams({ conversationId: undefined });
          }
        }
        const partialContent = streamedTextRef.current.trim();
        if (controller.signal.aborted) {
          const keptAfterStop = localAnswerMessage({
            id: `partial-${savedUserMessageId ?? Date.now()}`,
            conversationId: id ?? conversationId ?? "",
            content: partialContent,
            reason: "stopped",
          });
          if (keptAfterStop) setMessages((current) => [...current.filter((item) => item.id !== STREAMING_ID), keptAfterStop]);
          else setMessages((current) => current.filter((item) => item.id !== STREAMING_ID));
          setError(null);
          setRetryFailure(null);
          if (savedUserMessage) void logFrictionEvent({ eventKind: "response_stopped", screenKey: "chat", featureKey: "chat", stepKey: "response", conversationId, requestId: requestIdRef.current });
        } else if (savedUserMessage && savedUserMessageId && id && !streamCompleted && !writeApproval) {
          setMessages((current) => current.filter((item) => item.id !== STREAMING_ID));
          // The user message is already persisted. Retry only assistant
          // generation, never sendMessage again, so it cannot be duplicated.
          try {
            await new Promise<void>((resolve) => setTimeout(resolve, 1_500));
            await chatService.retryAssistant({
              conversationId: id,
              userMessageId: savedUserMessageId,
              modelProfileKey: "auto",
              executionMode: "auto",
              signal: controller.signal,
              onChunk(text) {
                streamedTextRef.current += text;
                setMessages((current) => {
                  const existing = current.find((item) => item.id === STREAMING_ID);
                  if (existing) return current.map((item) => item.id === STREAMING_ID ? { ...item, content: item.content + text } : item);
                  return [...current, { id: STREAMING_ID, conversationId: id!, role: "assistant", content: text, createdAt: new Date().toISOString(), modelId: null, status: "streaming" }];
                });
              },
              onDone(info) {
                raiseApprovalFromDone(info, savedUserMessageId);
              },
            });
            streamCompleted = true;
            const savedAfterRetry = await reloadMessages(id);
            keepAnswerIfUnsaved(savedAfterRetry, savedUserMessageId, id, streamedTextRef.current);
            return;
          } catch (retryCause) {
            const partialAfterRetry = streamedTextRef.current.trim();
            const keptAfterRetry = localAnswerMessage({
              id: `partial-${savedUserMessageId}`,
              conversationId: id!,
              content: partialAfterRetry,
              reason: "interrupted",
            });
            if (keptAfterRetry) setMessages((current) => [...current.filter((item) => item.id !== STREAMING_ID), keptAfterRetry]);
            else setMessages((current) => current.filter((item) => item.id !== STREAMING_ID));
            // The reason is kept only when it is one of our own sentences: a rejected fetch carries
            // the platform's English, and that used to be printed after an Arabic prefix.
            setError(retryFailureNotice(retryCause instanceof Error ? retryCause.message : "", isArabic));
            setRetryFailure({ conversationId: id, userMessageId: savedUserMessageId });
            void logFrictionEvent({ eventKind: "action_failed", screenKey: "chat", featureKey: "chat", stepKey: "send_failed_after_retry", errorCode: "send_failed_after_retry", conversationId: id, requestId: requestIdRef.current });
          }
        } else {
          // The sentence describes what he actually has. Text that arrived and never completed is
          // his: it stays, with the one line that says where it stops. A turn that completed keeps
          // its whole answer untouched - telling him it was cut would be false. No text at all means
          // there is nothing to describe, and the banner is the whole story.
          const partialUnfinished = streamedTextRef.current.trim();
          if (!streamCompleted && partialUnfinished) {
            const keptUnfinished = localAnswerMessage({
              id: `partial-${savedUserMessageId ?? Date.now()}`,
              conversationId: id ?? conversationId ?? "",
              content: partialUnfinished,
              reason: "interrupted",
            });
            if (keptUnfinished) setMessages((current) => [...current.filter((item) => item.id !== STREAMING_ID), keptUnfinished]);
          } else if (!streamCompleted) {
            setMessages((current) => current.filter((item) => item.id !== STREAMING_ID));
          }
          // The reason is kept only when it is one of our own sentences: a rejected fetch carries
          // the platform's English, and that used to be printed here verbatim (row 39).
          setError(sendFailureNotice(cause instanceof Error ? cause.message : "", isArabic));
          void logFrictionEvent({ eventKind: "action_failed", screenKey: "chat", featureKey: "chat", stepKey: "send_message", errorCode: "send_failed", conversationId, requestId: requestIdRef.current });
        }
      } finally {
        if (optimisticMessageIdRef.current === optimisticMessageId) optimisticMessageIdRef.current = null;
        if (abortRef.current === controller) abortRef.current = null;
        setIsSending(false);
        setActiveTaskMessageId(null);
        setActiveTaskLabel(null);
      }
    });
  };

  const retryResponse = async () => {
    const failed = retryFailure;
    if (!failed || isSending) return;
    setActiveTaskMessageId(failed.userMessageId);
    setCancelPendingMessageId(null);
    await runOnce(lock, async () => {
      setError(null);
      setRetryFailure(null);
      
      setIsSending(true); setSteps([]);
      setActiveTaskLabel(isArabic ? "جاري إعادة تنفيذ المهمة…" : "Retrying task…");
      const controller = new AbortController();
      abortRef.current = controller;
      streamedTextRef.current = "";
      let streamCompleted = false;
      try {
        await chatService.retryAssistant({
          ...failed,
          modelProfileKey: "auto",
          executionMode: "auto",
          signal: controller.signal,
          
          onChunk(text) {
            streamedTextRef.current += text;
            setMessages((current) => {
              const existing = current.find((item) => item.id === STREAMING_ID);
              if (existing) return current.map((item) => item.id === STREAMING_ID ? { ...item, content: item.content + text } : item);
              return [...current, { id: STREAMING_ID, conversationId: failed.conversationId, role: "assistant", content: text, createdAt: new Date().toISOString(), modelId: null, status: "streaming" }];
            });
          },
          onTaskUpdate(task) {
            setSteps((current) => noteStep(current, task));
            if (task.status === "running") setActiveTaskLabel(isArabic ? `جاري ${task.task}…` : `${task.task}…`);
            else if (task.status === "completed") setActiveTaskLabel(isArabic ? `تم ${task.task}` : `${task.task} completed`);
          },
        });
        streamCompleted = true;
        await reloadMessages(failed.conversationId);
      } catch (cause) {
        const keptAfterStoppingRetry = localAnswerMessage({
          id: `partial-${Date.now()}`,
          conversationId: failed.conversationId,
          content: streamedTextRef.current,
          reason: "stopped",
        });
        if (controller.signal.aborted && keptAfterStoppingRetry) {
          setMessages((current) => [...current.filter((item) => item.id !== STREAMING_ID), keptAfterStoppingRetry]);
        } else {
          setMessages((current) => current.filter((item) => item.id !== STREAMING_ID));
        }
        if (controller.signal.aborted) {
          setError(null);
          setRetryFailure(null);
        } else if (!streamCompleted) {
          setError(null);
          setRetryFailure(failed);
          void logFrictionEvent({ eventKind: "action_failed", screenKey: "chat", featureKey: "chat", stepKey: "send_message", errorCode: "retry_failed", conversationId: failed.conversationId, requestId: requestIdRef.current });
        } else {
          setError(noticeFor(cause, isArabic, { ar: "تعذر تحميل الرد. أعد تحميل المحادثة.", en: "Could not load the response. Reload the conversation." }));
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setIsSending(false);
        setActiveTaskMessageId(null);
        setActiveTaskLabel(null);
      }
    });
  };

  const cancelConnectorApproval = () => {
    setConnectorApproval(null);
    preflightLock.current = false;
  };

  const continueConnectorApproval = async () => {
    const approval = connectorApproval;
    if (!approval) return;
    setConnectorApproval(null);
    setIsSending(true); setSteps([]);
    setActiveTaskLabel(approval.connected ? isArabic ? "جارٍ تجهيز الإجراء الموافق عليه…" : "Preparing the approved action…" : isArabic ? "جارٍ الاتصال بالتطبيق…" : "Connecting to the app…");
    let keepApprovalOpen = false;
    try {
      if (!approval.connected) {
        const returned = await integrationService.openConnectFlow(approval.toolkit);
        if (!returned) return;
        const verified = await integrationService.preflight(approval.content);
        if (!verified.required || !verified.connected) {
          show(isArabic ? "لم يتم تأكيد الاتصال، لذلك لم يبدأ الطلب." : "The connection was not confirmed, so the request did not start.", "error");
          return;
        }
        if (approval.intent === "write") {
          keepApprovalOpen = true;
          setConnectorApproval({ ...approval, connected: true, accountExists: true, disabled: false });
          return;
        }
      }
      await sendText(approval.content, undefined, approval.writeApproval ?? undefined);
    } catch (cause) {
      show(noticeFor(cause, isArabic, { ar: "تعذّر إكمال الاتصال، ولم يبدأ الطلب.", en: "Could not complete the connection. The request did not start." }), "error");
    } finally {
      if (!keepApprovalOpen) preflightLock.current = false;
      setIsSending(false);
      setActiveTaskLabel(null);
    }
  };

  const dismissServerApproval = () => setServerApproval(null);

  const approveServerWrite = () => {
    const pending = serverApproval;
    if (!pending) return;
    setServerApproval(null);
    if (pending.card.requiresSecondConfirmation) {
      // The write card is not a yes for a destructive action: ask separately,
      // naming the object back, before anything is sent.
      setDestructiveConfirm(pending);
      return;
    }
    void runApprovedWrite(pending);
  };

  const confirmDestructiveWrite = () => {
    const pending = destructiveConfirm;
    if (!pending) return;
    setDestructiveConfirm(null);
    // The gate compares the binding string, never the display form: send the
    // server's own object when it sent one.
    void runApprovedWrite(pending, pending.card.object || approvalObject(pending.card.preview));
  };

  const runApprovedWrite = async (pending: { card: ServerApproval; userMessageId: string | null }, confirmObject?: string) => {
    await runOnce(lock, async () => {
      const conversationKey = conversationId;
      if (!conversationKey) return;
      const controller = new AbortController();
      abortRef.current = controller;
      streamedTextRef.current = "";
      setIsSending(true); setSteps([]);
      setError(null);
      setActiveTaskLabel(isArabic ? "جارٍ تنفيذ الإجراء الموافق عليه…" : "Running the approved action…");
      setMessages((current) => [...current, {
        id: STREAMING_ID,
        conversationId: conversationKey,
        role: "assistant",
        content: "",
        createdAt: new Date().toISOString(),
        modelId: null,
        status: "streaming",
      }]);
      try {
        await chatService.sendMessage({
          conversationId: conversationKey,
          content: pending.card.originalText,
          modelProfileKey: "auto",
          executionMode: "auto",
          writeApproval: {
            requestId: pending.card.requestId,
            originalText: pending.card.originalText,
            payload: pending.card.preview,
            ...(confirmObject ? { object: confirmObject, confirmObject } : {}),
          },
          reuseUserMessageId: pending.userMessageId ?? undefined,
          signal: controller.signal,
          onUserSaved() { /* the approved request reuses the message already in the thread */ },
          onChunk(text) {
            streamedTextRef.current += text;
            setMessages((current) => {
              const existing = current.find((item) => item.id === STREAMING_ID);
              if (existing) return current.map((item) => item.id === STREAMING_ID ? { ...item, content: item.content + text } : item);
              return [...current, { id: STREAMING_ID, conversationId: conversationKey, role: "assistant", content: text, createdAt: new Date().toISOString(), modelId: null, status: "streaming" }];
            });
          },
          onTaskUpdate(task) {
            setSteps((current) => noteStep(current, task));
            if (task.status === "running") setActiveTaskLabel(isArabic ? `جاري ${task.task}…` : `${task.task}…`);
            else if (task.status === "completed") setActiveTaskLabel(isArabic ? `تم ${task.task}` : `${task.task} completed`);
            else if (task.status === "failed") setActiveTaskLabel(isArabic ? `تعذر ${task.task}` : `${task.task} failed`);
          },
          onDone(info) {
            raiseApprovalFromDone(info, pending.userMessageId);
          },
        });
        await reloadMessages(conversationKey);
      } catch (cause) {
        setMessages((current) => current.filter((item) => item.id !== STREAMING_ID));
        setError(noticeFor(cause, isArabic, { ar: "تعذر تنفيذ الإجراء الموافق عليه. لم يتم تأكيد أي إرسال.", en: "Could not run the approved action. Nothing was confirmed as sent." }));
      } finally {
        setIsSending(false);
        setActiveTaskLabel(null);
      }
    });
  };

  const handleSend = (content: string, attachment?: ChatAttachment) => {
    void sendText(content, attachment);
  };

  const updateFeedback = async (messageId: string, value: MessageFeedback | null) => {
    const previous = feedbackByMessage[messageId] ?? null;
    setFeedbackByMessage((current) => {
      const next = { ...current };
      if (value) next[messageId] = value; else delete next[messageId];
      return next;
    });
    try { await chatService.setMessageFeedback(messageId, value); }
    catch (cause) {
      setFeedbackByMessage((current) => { const next = { ...current }; if (previous) next[messageId] = previous; else delete next[messageId]; return next; });
      show(noticeFor(cause, isArabic, { ar: "تعذّر حفظ التقييم. حاول مرة أخرى.", en: "Could not save the rating. Try again." }), "error");
    }
  };

  const editMessageAndRegenerate = async (messageId: string, content: string) => {
    if (!conversationId || isSending) return;
    setActiveTaskMessageId(messageId);
    setCancelPendingMessageId(null);
    const userIndex = messages.findIndex((message) => message.id === messageId && message.role === "user");
    if (userIndex < 0) throw new Error(isArabic ? "تعذر العثور على الرسالة المطلوب تعديلها." : "Could not find the message to edit.");
    const updatedUser = await chatService.updateUserMessage(messageId, content);
    const history = messages.slice(0, userIndex + 1).map((message) => message.id === messageId ? updatedUser : message);
    setMessages((current) => current.map((message) => message.id === messageId ? updatedUser : message));
    setResponseIndexByUser((current) => { const next = { ...current }; delete next[messageId]; return next; });
    setError(null);
    setIsSending(true); setSteps([]);
    setActiveTaskLabel(isArabic ? "جارٍ إعادة الرد على الرسالة المعدلة…" : "Regenerating the edited message response…");
    const controller = new AbortController();
    abortRef.current = controller;
    streamedTextRef.current = "";
    try {
      await chatService.regenerateAssistant({
        conversationId,
        history,
        modelProfileKey: "auto",
        executionMode: "auto",
        signal: controller.signal,
        onChunk(text) {
          streamedTextRef.current += text;
          setMessages((current) => {
            const existing = current.find((item) => item.id === STREAMING_ID);
            if (existing) return current.map((item) => item.id === STREAMING_ID ? { ...item, content: item.content + text } : item);
            return [...current, { id: STREAMING_ID, conversationId, role: "assistant", content: text, createdAt: new Date().toISOString(), modelId: null, status: "streaming" }];
          });
        },
      });
      await reloadMessages(conversationId);
    } catch (cause) {
      setMessages((current) => current.filter((item) => item.id !== STREAMING_ID));
      throw cause instanceof Error ? cause : new Error(isArabic ? "تعذرت إعادة توليد الرد بعد التعديل." : "Could not regenerate the response after editing.");
    } finally {
      abortRef.current = null;
      setIsSending(false);
      setActiveTaskMessageId(null);
      setActiveTaskLabel(null);
    }
  };

  const regenerate = async (messageId: string) => {
    if (!conversationId || isSending) return;
    const answerIndex = messages.findIndex((message) => message.id === messageId);
    if (answerIndex < 0) return;
    let userIndex = answerIndex - 1;
    while (userIndex >= 0 && messages[userIndex].role !== "user") userIndex -= 1;
    if (userIndex < 0) {
      show(isArabic ? "تعذّر العثور على رسالة المستخدم المرتبطة بهذا الرد." : "Could not find the user message associated with this response.", "error");
      return;
    }
    setActiveTaskMessageId(messages[userIndex].id);
    setCancelPendingMessageId(null);
    const history = messages.slice(0, userIndex + 1);
    setMessages(history);
    setIsSending(true); setSteps([]);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await chatService.regenerateAssistant({
        conversationId,
        history,
        modelProfileKey: "auto",
        executionMode: "auto",
        signal: controller.signal,
        onChunk(text) {
          setMessages((current) => {
            const existing = current.find((item) => item.id === STREAMING_ID);
            if (existing) return current.map((item) => item.id === STREAMING_ID ? { ...item, content: item.content + text } : item);
            return [...current, { id: STREAMING_ID, conversationId, role: "assistant", content: text, createdAt: new Date().toISOString(), modelId: null, status: "streaming" }];
          });
        },
      });
      await reloadMessages(conversationId);
    } catch (cause) {
      setMessages((current) => current.filter((item) => item.id !== STREAMING_ID));
      setError(noticeFor(cause, isArabic, { ar: "تعذرت إعادة توليد الرد.", en: "Could not regenerate the response." }));
    } finally {
      abortRef.current = null;
      setIsSending(false);
      setActiveTaskMessageId(null);
    }
  };

  const lastAssistantId = useMemo(() => [...messages].reverse().find((message) => message.role === "assistant")?.id ?? null, [messages]);
  const renderMessage = ({ item }: { item: DisplayMessage }) => {
    const execution = BASIC_CHAT_ONLY ? undefined : item.role === "user" ? agentProgress.find((progress) => progress.userMessageId === item.id) : undefined;
    return (
      <View>
    <MessageBubble
      messageId={item.id}
      role={item.role === "user" ? "user" : "assistant"}
      content={item.content}
      attachments={item.attachments}
      isStreaming={item.status === "streaming"}
      generationState={item.generationState}
      studioIntent={BASIC_CHAT_ONLY ? null : item.role === "user" ? getStudioIntent(item.content) : null}
      onOpenStudio={() => router.push("/studio")}
      feedback={feedbackByMessage[item.id] ?? null}
      edited={Boolean(item.editedAt)}
      responseVariants={item.responseVariants}
      responseIndex={item.responseIndex}
      onResponseIndexChange={(index) => { if (item.responseOwnerId) setResponseIndexByUser((current) => ({ ...current, [item.responseOwnerId!]: index })); }}
      onEditSave={item.role === "user" ? (content) => editMessageAndRegenerate(item.id, content) : undefined}
      onFeedback={item.role === "assistant" && item.status !== "streaming" ? (value) => updateFeedback(item.id, value) : undefined}
    />
    {item.role === "assistant" && item.id === lastAssistantId && steps.length > 0 ? <StepsPanel steps={steps} /> : null}
    {execution ? <AgentExecutionCard progress={execution} canCancel={isSending && activeTaskMessageId === execution.userMessageId && Boolean(abortRef.current)} cancelPending={cancelPendingMessageId === execution.userMessageId} onCancel={() => cancelAgentExecution(execution.userMessageId)} /> : null}
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right", "bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : Platform.OS === "android" ? "height" : undefined} keyboardVerticalOffset={Platform.OS === "ios" ? 90 : 0}>
        <View style={styles.appBar}>
          <Pressable
            onPress={() => router.canGoBack() ? router.back() : router.replace("/home" as never)}
            style={styles.headerButton}
            accessibilityRole="button"
            accessibilityLabel={isArabic ? "الخروج من المحادثة" : "Exit conversation"}
          >
            <Ionicons name="arrow-forward" size={22} color={colors.textPrimary} />
          </Pressable>
        </View>

        {error ? <Pressable onPress={() => setError(null)} style={styles.errorBox}><Text style={styles.errorText}>{error}  ×</Text></Pressable> : null}
        {retryFailure ? <View style={styles.retryWarning} accessibilityRole="alert"><Text style={styles.retryWarningText}>{isArabic ? "حُفظت رسالتك، لكن تعذّر إكمال الرد." : "Your message was saved, but the response could not be completed."}</Text><Pressable onPress={() => void retryResponse()} disabled={isSending} accessibilityRole="button" accessibilityLabel={isArabic ? "إعادة محاولة الرد" : "Retry response"} style={styles.retryButton}><Text style={styles.retryButtonText}>{isSending ? (isArabic ? "جارٍ إعادة المحاولة…" : "Retrying…") : (isArabic ? "إعادة المحاولة" : "Retry")}</Text></Pressable></View> : null}
        {isLoading ? <View style={styles.loading}><ActivityIndicator color={colors.primary} /><Text style={styles.loadingText}>{isArabic ? "جارٍ تحميل المحادثة…" : "Loading conversation…"}</Text></View> : messages.length === 0 ? (
          <View style={styles.empty}>
            <AppLogo size={132} accessibilityLabel="شعار Solina" />
          </View>
        ) : (
          <View style={styles.messageListContainer}>
            <FlatList
              ref={listRef}
              style={styles.messages}
              contentContainerStyle={styles.messageContent}
              data={displayMessages}
              renderItem={renderMessage}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              onScroll={handleMessageScroll}
              scrollEventThrottle={16}
              onContentSizeChange={handleMessageContentSizeChange}
            />
            {showScrollToBottom ? <TouchableOpacity
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={isArabic ? "الانتقال إلى أحدث رسالة" : "Scroll to latest message"}
              onPress={scrollToLatestMessage}
              style={styles.scrollToBottomButton}
            ><Ionicons name="chevron-down" size={22} color={colors.textPrimary} /></TouchableOpacity> : null}
          </View>
        )}
        {isUploadingAttachment ? <View style={styles.uploadStatus}><ActivityIndicator size="small" color={colors.primary} /><Text style={styles.loadingText}>{isArabic ? "جارٍ رفع المرفق…" : "Uploading attachment…"}</Text></View> : null}
        <StreamingStatus isStreaming={isSending} taskLabel={activeTaskLabel} onCancel={() => abortRef.current?.abort()} />
        {messages.length === 0 && !isLoading ? (
          <Text style={styles.reviewDisclaimer}>
            {isArabic ? "قد تحتاج بعض الإجابات إلى مراجعة." : "Some answers may need review."}
          </Text>
        ) : null}
        <ChatComposer
          ref={composerRef}
          basicMode={BASIC_CHAT_ONLY}
          onSend={handleSend}
          disabled={isSending || Boolean(connectorApproval) || Boolean(serverApproval) || Boolean(destructiveConfirm)}
          isStreaming={isSending}
          onCancel={() => abortRef.current?.abort()}
        />
      </KeyboardAvoidingView>
            <BottomSheet
        visible={Boolean(serverApproval)}
        title={isArabic ? "تأكيد الإجراء" : "Confirm this action"}
        onClose={dismissServerApproval}
      >
        {serverApproval ? (() => {
          const { card } = serverApproval;
          return <View style={styles.connectorApproval}>
            <Text style={styles.connectorApprovalText}>{isArabic
              ? `النموذج توقف قبل تنفيذ إجراء كتابة على ${card.toolLabel}. هذه هي البيانات التي كان سيرسلها بالضبط؛ لا شيء نُفّذ بعد.`
              : `The model stopped before running a write on ${card.toolLabel}. This is exactly what it was about to send; nothing has run yet.`}</Text>
            {card.fields.length > 0 ? card.fields.map((field) => (
              <View key={field.key} style={styles.approvalField}>
                <Text style={styles.approvalFieldLabel}>{field.label}</Text>
                <Text style={styles.approvalFieldValue}>{field.value}</Text>
              </View>
            )) : (
              <Text style={styles.connectorApprovalText}>{isArabic
                ? `الخادم لم يرسل نصًا مُركّبًا لهذا الإجراء. الحقول غير المتاحة: ${card.missingFields.join("، ")}. لا يمكن الموافقة على رسالة لم تُكتب بعد.`
                : `The server sent no composed text for this action. Missing: ${card.missingFields.join(", ")}. There is no message to approve yet.`}</Text>
            )}
            {card.fields.length > 0 && !card.hasComposedMessage ? (
              <Text style={styles.connectorApprovalText}>{isArabic
                ? `هذه الحقول كما أرسلها الخادم فقط، ولا تتضمن: ${card.missingFields.join("، ")}.`
                : `These are only the fields the server sent; they do not include: ${card.missingFields.join(", ")}.`}</Text>
            ) : null}
            <View style={styles.connectorRequest}><Text style={styles.connectorRequestText}>{card.originalText}</Text></View>
            <View style={styles.connectorActions}>
              <Pressable style={styles.connectorCancel} onPress={dismissServerApproval} accessibilityRole="button"><Text style={styles.connectorCancelText}>{isArabic ? "إلغاء" : "Cancel"}</Text></Pressable>
              <Pressable style={styles.connectorContinue} onPress={() => void approveServerWrite()} accessibilityRole="button">
                <Text style={styles.connectorContinueText}>{isArabic ? "تأكيد وتنفيذ" : "Confirm and run"}</Text>
              </Pressable>
            </View>
          </View>;
        })() : null}
      </BottomSheet>
      <BottomSheet
        visible={Boolean(destructiveConfirm)}
        title={isArabic ? "تأكيد أخير" : "Final confirmation"}
        onClose={() => setDestructiveConfirm(null)}
      >
        {destructiveConfirm ? (
          <View style={styles.connectorApproval}>
            <Text style={styles.connectorApprovalText}>{destructiveConfirm.card.question
              || confirmSentence(destructiveConfirm.card.preview, isArabic)}</Text>
            <View style={styles.connectorActions}>
              <Pressable style={styles.connectorCancel} onPress={() => setDestructiveConfirm(null)} accessibilityRole="button"><Text style={styles.connectorCancelText}>{isArabic ? "لا، بلاش" : "No, cancel"}</Text></Pressable>
              <Pressable style={styles.connectorContinue} onPress={confirmDestructiveWrite} accessibilityRole="button">
                <Text style={styles.connectorContinueText}>{isArabic ? "أيوه، نفّذ" : "Yes, do it"}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </BottomSheet>
      <BottomSheet
        visible={Boolean(connectorApproval)}
        title={connectorApproval?.connected ? (isArabic ? "مراجعة الإجراء" : "Review action") : (isArabic ? "يلزم الاتصال قبل تنفيذ الطلب" : "Connect before running this request")}
        onClose={cancelConnectorApproval}
      >
        {connectorApproval ? (() => {
          const name = connectorApproval.toolkit === "gmail" ? "Gmail" : connectorApproval.toolkit === "googledrive" ? "Google Drive" : "GitHub";
          const accountState = connectorApproval.disabled ? (isArabic ? "الحساب مرتبط لكنه معطّل حاليًا." : "The account is connected but disabled.") : connectorApproval.accountExists ? (isArabic ? "الحساب مرتبط لكنه غير نشط." : "The account is connected but inactive.") : (isArabic ? "الحساب غير مرتبط." : "The account is not connected.");
          return <View style={styles.connectorApproval}>
            <Text style={styles.connectorApprovalText}>{connectorApproval.connected
              ? (isArabic ? `الطلب يتضمن إجراءً على حسابك في ${name}. راجع النص التالي؛ لن يُنفّذ أي إرسال أو تعديل أو حذف دون تأكيدك.` : `This request includes an action on your ${name} account. Review it below; nothing will be sent, changed, or deleted without your confirmation.`)
              : (isArabic ? `${accountState} لن يبدأ الطلب قبل اكتمال الربط${connectorApproval.intent === "write" ? "، وبعد الربط ستراجع الإجراء وتؤكده بشكل منفصل." : " ومراجعة حالة الاتصال."}` : `${accountState} The request will not start until the connection is complete${connectorApproval.intent === "write" ? "; you will then review and separately confirm the action." : " and its status is verified."}`)}</Text>
            <View style={styles.connectorRequest}><Text style={styles.connectorRequestText}>{connectorApproval.content}</Text></View>
            <View style={styles.connectorActions}>
              <Pressable style={styles.connectorCancel} onPress={cancelConnectorApproval} accessibilityRole="button"><Text style={styles.connectorCancelText}>{isArabic ? "إلغاء" : "Cancel"}</Text></Pressable>
              <Pressable style={styles.connectorContinue} onPress={() => void continueConnectorApproval()} accessibilityRole="button">
                <Text style={styles.connectorContinueText}>{connectorApproval.connected ? (isArabic ? "تأكيد وتنفيذ الطلب" : "Confirm and run") : connectorApproval.intent === "write" ? (isArabic ? "اتصال، ثم مراجعة التنفيذ" : "Connect, then review") : (isArabic ? "اتصال ومتابعة المهمة" : "Connect and continue")}</Text>
              </Pressable>
            </View>
          </View>;
        })() : null}
      </BottomSheet>
    </SafeAreaView>
  );
}

const createStyles = (colors: ThemePalette, isArabic: boolean) => {
  const canvasBackground = colors.background === "#0A0A0A" ? "#000000" : colors.background;
  return StyleSheet.create({
  safe: { flex: 1, backgroundColor: canvasBackground },
  flex: { flex: 1 },
  appBar: { minHeight: 58, flexDirection: "row", direction: "ltr", alignItems: "center", justifyContent: "flex-end", paddingHorizontal: Platform.OS === "web" ? 24 : 18, backgroundColor: canvasBackground },
  headerButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22, backgroundColor: "transparent", borderWidth: 0 },
  errorBox: { marginHorizontal: 14, marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.error },
  errorText: { color: colors.error, textAlign: isArabic ? "right" : "left", fontSize: 12 },
  retryWarning: { marginHorizontal: 14, marginTop: 8, padding: 12, borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.divider, flexDirection: isArabic ? "row-reverse" : "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  retryWarningText: { color: colors.textSecondary, textAlign: isArabic ? "right" : "left", fontSize: 12, flex: 1 },
  retryButton: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: colors.primary },
  retryButtonText: { color: colors.surface, fontSize: 12, fontWeight: "700" },
  loading: { flex: 1, justifyContent: "center", alignItems: "center", gap: 10 },
  loadingText: { color: colors.textSecondary },
  uploadStatus: { flexDirection: isArabic ? "row-reverse" : "row", justifyContent: "center", alignItems: "center", gap: 8, paddingVertical: 8 },
  messages: { flex: 1 },
  messageListContainer: { flex: 1, position: "relative" },
  scrollToBottomButton: { position: "absolute", right: 24, bottom: 12, width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceElevated, borderWidth: 1, borderColor: colors.divider, elevation: 5, zIndex: 2 },
  messageContent: { flexGrow: 1, paddingVertical: 12 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 12, paddingVertical: 16, width: "100%", maxWidth: 1440, alignSelf: "center" },
  reviewDisclaimer: { color: colors.textMuted, fontSize: 10, lineHeight: 16, textAlign: "center", paddingHorizontal: 16, paddingBottom: 7 },
  connectorApproval: { gap: 14, paddingBottom: 8 },
  approvalField: { gap: 4, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, backgroundColor: colors.surface },
  approvalFieldLabel: { color: colors.textSecondary, fontSize: 12, textTransform: "uppercase", letterSpacing: 0.6, textAlign: isArabic ? "right" : "left" },
  approvalFieldValue: { color: colors.textPrimary, fontSize: 14, lineHeight: 22, textAlign: isArabic ? "right" : "left" },
  connectorApprovalText: { color: colors.textSecondary, textAlign: isArabic ? "right" : "left", fontSize: 13, lineHeight: 21 },
  connectorRequest: { padding: 12, borderRadius: 12, backgroundColor: colors.inputBackground, borderWidth: 1, borderColor: colors.divider, maxHeight: 180 },
  connectorRequestText: { color: colors.textPrimary, textAlign: isArabic ? "right" : "left", fontSize: 12, lineHeight: 19 },
  connectorActions: { flexDirection: isArabic ? "row-reverse" : "row", gap: 10 },
  connectorCancel: { minHeight: 46, paddingHorizontal: 18, borderRadius: 13, borderWidth: 1, borderColor: colors.divider, alignItems: "center", justifyContent: "center" },
  connectorCancelText: { color: colors.textSecondary, fontWeight: "700" },
  connectorContinue: { flex: 1, minHeight: 46, paddingHorizontal: 14, borderRadius: 13, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  connectorContinueText: { color: colors.onPrimary, fontSize: 12, fontWeight: "800", textAlign: "center" },
});
};
