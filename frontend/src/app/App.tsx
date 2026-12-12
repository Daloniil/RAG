import React, { useCallback, useEffect, useRef, useState } from "react";
import { useDmConversationsQuery } from "../entities/dm/api/dmQueries";
import { useMeQuery } from "../entities/user/api/userQueries";
import { useAuthStore } from "../entities/user/model/authStore";
import { useChatStore } from "../features/chat/model/chatStore";
import { useUiStore } from "../features/chat/model/uiStore";
import { useDmStore } from "../features/dm/model/dmStore";
import { api, getStoredToken, setStoredToken } from "../shared/api/client";
import { AuthScreen } from "../features/auth/AuthScreen";
import { ChatSidebar } from "../widgets/chat-sidebar/ChatSidebar";
import {
  IconActivity,
  IconCheck,
  IconClose,
  IconCopy,
  IconDownload,
  IconEdit,
  IconImage,
  IconInfo,
  IconLoader,
  IconMic,
  IconReply,
  IconSearch,
  IconSend,
  IconSmile,
  IconSparkles,
  IconStop,
} from "../shared/ui/Icons";
import { ChatInfoDrawer, ChatInfoTab } from "../widgets/chat-info/ChatInfoDrawer";
import { downloadAttachment } from "../shared/lib/media";
import { InspectorPanel, InspectorTab } from "../widgets/inspector/InspectorPanel";
import { MarkdownContent } from "../shared/ui/MarkdownContent";
import { FloatingAiBubble } from "../widgets/floating-ai/FloatingAiBubble";
import { BoardPage } from "../pages/board/BoardPage";
import { DirectMessagesPage } from "../pages/dm/DirectMessagesPage";
import { Topbar } from "../widgets/topbar/Topbar";
import { ProfileModal } from "../features/profile/ProfileModal";
import { TaskQuickViewModal } from "../widgets/task-modal/TaskQuickViewModal";
import { UserProfileViewerModal } from "../features/profile/UserProfileViewerModal";
import { ActiveVoiceRecorder, startWhisperVoiceRecorder } from "../shared/lib/voiceRecorder";
import {
  ChatAttachment,
  ChatMessage,
  ChatSession,
  IndexedDocItem,
  MemoryItem,
  ToolSchema,
  TraceStep,
  User,
} from "../shared/types";

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionResultEvent {
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

const REACTION_OPTIONS: Array<{ code: string; emoji: string; label: string }> = [
  { code: "thumbs_up", emoji: "👍", label: "Нравится" },
  { code: "heart", emoji: "❤️", label: "Сердце" },
  { code: "laugh", emoji: "😂", label: "Смех" },
  { code: "fire", emoji: "🔥", label: "Огонь" },
  { code: "eyes", emoji: "👀", label: "Смотрю" },
  { code: "tada", emoji: "🎉", label: "Ура" },
];
const CODE_TO_EMOJI: Record<string, string> = Object.fromEntries(
  REACTION_OPTIONS.map((r) => [r.code, r.emoji])
);

const QUICK_PROMPTS = [
  {
    title: "Больничный и отпуск",
    prompt: "Как мне взять больничный?",
    desc: "Поиск по внутренней документации компании",
  },
  {
    title: "Контекст и память",
    prompt: "Что ты уже знаешь обо мне?",
    desc: "Проверка сохранённых фактов в Pinecone",
  },
  {
    title: "Текущая дата и задачи",
    prompt: "Какая сегодня дата?",
    desc: "Вызов системных инструментов агента",
  },
];

function formatMsgTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatFullDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString();
}

function getChatIdFromUrl(): string | null {
  const match = window.location.pathname.match(/^\/chats\/([a-zA-Z0-9_-]+)\/?$/);
  if (match) return match[1];
  const queryId = new URLSearchParams(window.location.search).get("chat");
  return queryId || null;
}

function setUrlChatId(chatId: string | null, replace = false): void {
  const targetPath = chatId ? `/chats/${encodeURIComponent(chatId)}` : "/";
  if (window.location.pathname === targetPath) return;
  if (replace) {
    window.history.replaceState(null, "", targetPath);
  } else {
    window.history.pushState(null, "", targetPath);
  }
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Ошибка чтения файла"));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionInstance) | null {
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function App() {
  const user = useAuthStore((s) => s.user);
  const authLoading = useAuthStore((s) => s.authLoading);
  const setUser = useAuthStore((s) => s.setUser);
  const setAuthLoading = useAuthStore((s) => s.setAuthLoading);
  const logoutStore = useAuthStore((s) => s.logout);

  const pageView = useUiStore((s) => s.pageView);
  const boardTaskId = useUiStore((s) => s.boardTaskId);
  const quickTaskId = useUiStore((s) => s.quickTaskId);
  const viewingUsername = useUiStore((s) => s.viewingUsername);
  const showInspector = useUiStore((s) => s.showInspector);
  const wideInspector = useUiStore((s) => s.wideInspector);
  const activeTab = useUiStore((s) => s.activeTab);
  const showProfileModal = useUiStore((s) => s.showProfileModal);
  const setPageView = useUiStore((s) => s.setPageView);
  const setBoardTaskId = useUiStore((s) => s.setBoardTaskId);
  const setQuickTaskId = useUiStore((s) => s.setQuickTaskId);
  const setViewingUsername = useUiStore((s) => s.setViewingUsername);
  const setShowInspector = useUiStore((s) => s.setShowInspector);
  const toggleWideInspector = useUiStore((s) => s.toggleWideInspector);
  const setActiveTab = useUiStore((s) => s.setActiveTab);
  const setShowProfileModal = useUiStore((s) => s.setShowProfileModal);

  const dmPeer = useDmStore((s) => s.selectedPeer);
  const setDmPeer = useDmStore((s) => s.setSelectedPeer);
  const setDmUnreadTotal = useDmStore((s) => s.setDmUnreadTotal);

  const activeChatId = useChatStore((s) => s.activeChatId);
  const selectedMsgId = useChatStore((s) => s.selectedMsgId);
  const setActiveChatId = useChatStore((s) => s.setActiveChatId);
  const setSelectedMsgId = useChatStore((s) => s.setSelectedMsgId);

  const hasToken = Boolean(getStoredToken());
  const meQuery = useMeQuery(hasToken && !user);
  const dmConvQuery = useDmConversationsQuery(Boolean(user?.id));

  useEffect(() => {
    if (!hasToken) {
      setAuthLoading(false);
      return;
    }
    if (meQuery.data) {
      setUser(meQuery.data);
      setAuthLoading(false);
    } else if (meQuery.isError) {
      setStoredToken(null);
      setAuthLoading(false);
    }
  }, [hasToken, meQuery.data, meQuery.isError, setUser, setAuthLoading]);

  useEffect(() => {
    if (dmConvQuery.data) {
      const total = dmConvQuery.data.reduce((acc, c) => acc + (c.unread_count || 0), 0);
      setDmUnreadTotal(total);
    }
  }, [dmConvQuery.data, setDmUnreadTotal]);

  // Multi-chat state
  const [chats, setChats] = useState<ChatSession[]>([]);
  const [loadingChats, setLoadingChats] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingChatMessages, setLoadingChatMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);

  // Composer & message interactions
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [replyToMsg, setReplyToMsg] = useState<ChatMessage | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [draftBeforeEdit, setDraftBeforeEdit] = useState<string>("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [emojiPickerMsgId, setEmojiPickerMsgId] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [chatInfoOpen, setChatInfoOpen] = useState(false);
  const [chatInfoTab, setChatInfoTab] = useState<ChatInfoTab>("info");
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);

  // Inspector data
  const [tools, setTools] = useState<ToolSchema[]>([]);
  const [memoryNs, setMemoryNs] = useState<string>("");
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [docs, setDocs] = useState<IndexedDocItem[]>([]);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const whisperRecorderRef = useRef<ActiveVoiceRecorder | null>(null);
  const voiceBaseInputRef = useRef<string>("");
  const speechSupported =
    Boolean(getSpeechRecognitionCtor()) ||
    Boolean(typeof navigator !== "undefined" && navigator.mediaDevices);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const skipAutoScrollRef = useRef(false);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // React Query handles initial /me fetch above

  useEffect(() => {
    if (!user?.id) return;
    loadInitialData();
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    const onPopState = () => {
      if (window.location.pathname.startsWith("/board")) {
        const raw = new URLSearchParams(window.location.search).get("task");
        const id = raw ? Number(raw) : null;
        setBoardTaskId(id && Number.isInteger(id) && id > 0 ? id : null);
        setPageView("board");
        return;
      }
      if (window.location.pathname.startsWith("/dm")) {
        setPageView("dm");
        return;
      }
      setPageView("chat");
      const urlChatId = getChatIdFromUrl();
      if (urlChatId && chats.some((c) => c.id === urlChatId) && urlChatId !== activeChatId) {
        selectChat(urlChatId, { updateUrl: false });
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [user, chats, activeChatId]);

  useEffect(() => {
    if (skipAutoScrollRef.current) {
      skipAutoScrollRef.current = false;
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Global Escape handler for lightbox, emoji picker, edit, reply
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (lightboxUrl) {
        setLightboxUrl(null);
      } else if (emojiPickerMsgId) {
        setEmojiPickerMsgId(null);
      } else if (editingMsg) {
        cancelEditing();
      } else if (replyToMsg) {
        setReplyToMsg(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxUrl, emojiPickerMsgId, editingMsg, replyToMsg, draftBeforeEdit]);

  // Auto-resize composer textarea without spurious scrollbar on single line
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(el.scrollHeight, 180);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 180 ? "auto" : "hidden";
  }, [input]);

  async function loadInitialData() {
    setLoadingChats(true);
    setLoadingChatMessages(true);
    try {
      const [chatList, toolsRes, memRes, docsRes] = await Promise.all([
        api.getChats(),
        api.getTools().catch(() => ({ tools: [] })),
        api.getMemory().catch(() => ({ namespace: "", memories: [] })),
        api.getDocs().catch(() => []),
      ]);
      setTools(toolsRes.tools);
      setMemoryNs(memRes.namespace);
      setMemories(memRes.memories);
      setDocs(docsRes);

      if (chatList.length > 0) {
        setChats(chatList);
        setLoadingChats(false);
        const urlChatId = getChatIdFromUrl();
        const targetChat =
          (urlChatId && chatList.find((c) => c.id === urlChatId)) || chatList[0];
        await selectChat(targetChat.id, { replaceUrl: true });
      } else {
        const created = await api.createChat("Новый чат");
        setChats([created]);
        setLoadingChats(false);
        setActiveChatId(created.id);
        setUrlChatId(created.id, true);
        setMessages([]);
        setSelectedMsgId(null);
        setLoadingChatMessages(false);
      }
    } catch (err) {
      console.error(err);
      setLoadingChats(false);
      setLoadingChatMessages(false);
    }
  }

  async function selectChat(
    chatId: string,
    opts: { updateUrl?: boolean; replaceUrl?: boolean } = {}
  ) {
    const { updateUrl = true, replaceUrl = false } = opts;
    if (updateUrl) {
      setUrlChatId(chatId, replaceUrl);
    }
    setActiveChatId(chatId);
    setChatError(null);
    setReplyToMsg(null);
    setEditingMsg(null);
    setDraftBeforeEdit("");
    setEmojiPickerMsgId(null);
    setLoadingChatMessages(true);
    setHasMoreMessages(false);
    setNextCursor(null);
    try {
      const page = await api.getChatMessages(chatId, 25);
      setMessages(page.messages);
      setHasMoreMessages(page.has_more);
      setNextCursor(page.next_cursor);
      const lastAssistant = [...page.messages].reverse().find((m) => m.role === "assistant");
      setSelectedMsgId(lastAssistant ? lastAssistant.id : null);
    } finally {
      setLoadingChatMessages(false);
    }
  }

  async function loadOlderMessages() {
    if (!activeChatId || !hasMoreMessages || !nextCursor || loadingOlderMessages) return;
    const container = messagesContainerRef.current;
    const prevScrollHeight = container ? container.scrollHeight : 0;
    const prevScrollTop = container ? container.scrollTop : 0;

    setLoadingOlderMessages(true);
    try {
      const page = await api.getChatMessages(activeChatId, 25, nextCursor);
      skipAutoScrollRef.current = true;
      setMessages((prev) => [...page.messages, ...prev]);
      setHasMoreMessages(page.has_more);
      setNextCursor(page.next_cursor);
      requestAnimationFrame(() => {
        if (container) {
          const newScrollHeight = container.scrollHeight;
          container.scrollTop = prevScrollTop + (newScrollHeight - prevScrollHeight);
        }
      });
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingOlderMessages(false);
    }
  }

  function handleChatScroll() {
    const container = messagesContainerRef.current;
    if (!container) return;
    if (container.scrollTop < 60 && hasMoreMessages && !loadingOlderMessages) {
      loadOlderMessages();
    }
  }

  async function handleNewChat() {
    const created = await api.createChat("Новый чат");
    setChats((prev) => [created, ...prev]);
    setActiveChatId(created.id);
    setUrlChatId(created.id);
    setMessages([]);
    setSelectedMsgId(null);
    setReplyToMsg(null);
    setEditingMsg(null);
    setDraftBeforeEdit("");
    setChatError(null);
    setTimeout(() => composerRef.current?.focus(), 0);
  }

  async function handleDeleteChat(chatId: string) {
    await api.deleteChat(chatId);
    const remaining = chats.filter((c) => c.id !== chatId);
    if (remaining.length === 0) {
      const created = await api.createChat("Новый чат");
      setChats([created]);
      setActiveChatId(created.id);
      setUrlChatId(created.id, true);
      setMessages([]);
      setSelectedMsgId(null);
    } else {
      setChats(remaining);
      if (activeChatId === chatId) {
        await selectChat(remaining[0].id, { replaceUrl: true });
      }
    }
  }

  const refreshSideData = useCallback(async () => {
    const [memRes, docsRes] = await Promise.all([
      api.getMemory().catch(() => ({ namespace: memoryNs, memories: [] })),
      api.getDocs().catch(() => []),
    ]);
    setMemoryNs(memRes.namespace);
    setMemories(memRes.memories);
    setDocs(docsRes);
  }, [memoryNs]);

  function handleLogout() {
    logoutStore();
    setUrlChatId(null, true);
    setChats([]);
    setActiveChatId(null);
    setMessages([]);
    setMemories([]);
    setSelectedMsgId(null);
  }

  async function toggleVoiceInput() {
    if (isRecording && whisperRecorderRef.current) {
      const rec = whisperRecorderRef.current;
      whisperRecorderRef.current = null;
      setIsRecording(false);
      setIsTranscribing(true);
      try {
        const text = await rec.stopAndTranscribe();
        if (text) {
          setInput((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text));
        }
      } catch (err) {
        setChatError(err instanceof Error ? err.message : "Ошибка распознавания Whisper");
      } finally {
        setIsTranscribing(false);
      }
      return;
    }

    if (isRecording && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsRecording(false);
      return;
    }

    if (typeof navigator !== "undefined" && navigator.mediaDevices && typeof MediaRecorder !== "undefined") {
      setChatError(null);
      try {
        const rec = await startWhisperVoiceRecorder();
        whisperRecorderRef.current = rec;
        setIsRecording(true);
        return;
      } catch (err) {
        setChatError(err instanceof Error ? err.message : "Нет доступа к микрофону");
        return;
      }
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setChatError("Голосовой ввод не поддерживается в этом браузере (используйте Chrome/Safari).");
      return;
    }

    setChatError(null);
    voiceBaseInputRef.current = input.trim() ? `${input.trim()} ` : "";

    const recognition = new Ctor();
    recognition.lang = "ru-RU";
    recognition.continuous = true;
    recognition.interimResults = true;

    recognition.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      setInput(`${voiceBaseInputRef.current}${transcript}`);
    };

    recognition.onerror = (event) => {
      if (event.error !== "aborted") {
        setChatError(`Ошибка голосового ввода: ${event.error}`);
      }
      setIsRecording(false);
    };

    recognition.onend = () => {
      setIsRecording(false);
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    setIsRecording(true);
    recognition.start();
  }

  async function handleAttachPhotos(fileList: FileList | File[]) {
    const files = Array.from(fileList).filter((f) =>
      ["image/png", "image/jpeg", "image/webp"].includes(f.type)
    );
    if (files.length === 0) {
      setChatError("Поддерживаются только изображения (PNG, JPEG, WEBP).");
      return;
    }
    const availableSlots = 10 - pendingAttachments.length;
    if (availableSlots <= 0) {
      setChatError("К одному сообщению можно прикрепить максимум 10 фото.");
      return;
    }
    const selected = files.slice(0, availableSlots);
    if (files.length > availableSlots) {
      setChatError(`Добавлены первые ${availableSlots} фото (лимит — 10 фото на сообщение).`);
    } else {
      setChatError(null);
    }

    setUploadingPhotos(true);
    try {
      const prepared = await Promise.all(
        selected.map(async (file) => {
          const buf = await file.arrayBuffer();
          const sha256 = await computeSha256Hex(buf);
          const dataUrl = await fileToDataUrl(file);
          return { sha256, dataUrl };
        })
      );

      const checkRes = await api.checkMediaHashes(prepared.map((p) => p.sha256));
      const newAttachments: ChatAttachment[] = [];

      for (const item of prepared) {
        const hit = checkRes.results[item.sha256];
        if (hit) {
          newAttachments.push({
            url: hit.url,
            contentType: hit.contentType,
            sha256: item.sha256,
            cached: true,
          });
        } else {
          const uploaded = await api.uploadMedia(item.dataUrl);
          newAttachments.push(uploaded);
        }
      }
      setPendingAttachments((prev) => [...prev, ...newAttachments].slice(0, 10));
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Ошибка загрузки фото в S3");
    } finally {
      setUploadingPhotos(false);
    }
  }

  async function sendTextMessage(rawText: string) {
    const text = rawText.trim();
    if ((!text && pendingAttachments.length === 0) || sending) return;

    setChatError(null);
    setInput("");
    setSending(true);

    const tempId = `temp-${Date.now()}`;
    const currentReply = replyToMsg;
    const currentAttachments = [...pendingAttachments];
    setReplyToMsg(null);
    setPendingAttachments([]);

    const optimisticUserMsg: ChatMessage = {
      id: tempId,
      chat_id: activeChatId || "",
      role: "user",
      content: text,
      attachments: currentAttachments,
      created_at: new Date().toISOString(),
      reply_to: currentReply
        ? {
            id: currentReply.id,
            role: currentReply.role,
            content: currentReply.content.slice(0, 140),
          }
        : null,
      reactions: {},
    };
    setMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      let targetChatId = activeChatId;
      if (!targetChatId) {
        const created = await api.createChat("Новый чат");
        setChats((prev) => [created, ...prev]);
        targetChatId = created.id;
        setActiveChatId(created.id);
        setUrlChatId(created.id, true);
      }

      const resp = await api.sendMessage(
        targetChatId,
        text,
        currentReply?.id,
        currentAttachments
      );
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempId),
        resp.user_message,
        resp.assistant_message,
      ]);
      setChats((prev) => [resp.chat, ...prev.filter((c) => c.id !== resp.chat.id)]);
      setSelectedMsgId(resp.assistant_message.id);
      if (resp.profile_updated) {
        api.me().then(setUser).catch(() => {});
      }
      await refreshSideData();
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setChatError(err instanceof Error ? err.message : "Не удалось отправить сообщение");
      setInput(text);
      setPendingAttachments(currentAttachments);
    } finally {
      setSending(false);
      setTimeout(() => composerRef.current?.focus(), 0);
    }
  }

  function startEditingMessage(msg: ChatMessage) {
    if (!editingMsg) {
      setDraftBeforeEdit(input);
    }
    setReplyToMsg(null);
    setPendingAttachments([]);
    setEmojiPickerMsgId(null);
    setEditingMsg(msg);
    setInput(msg.content);
    setTimeout(() => {
      const el = composerRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(msg.content.length, msg.content.length);
      }
    }, 0);
  }

  function cancelEditing() {
    setEditingMsg(null);
    setInput(draftBeforeEdit);
    setDraftBeforeEdit("");
    setTimeout(() => composerRef.current?.focus(), 0);
  }

  function startReplyingMessage(msg: ChatMessage) {
    if (editingMsg) {
      setEditingMsg(null);
      setInput(draftBeforeEdit);
      setDraftBeforeEdit("");
    }
    setEmojiPickerMsgId(null);
    setReplyToMsg(msg);
    setTimeout(() => composerRef.current?.focus(), 0);
  }

  async function handleSaveEditedMsg() {
    if (!activeChatId || !editingMsg || !input.trim() || savingEdit) return;
    const trimmed = input.trim();
    if (trimmed === editingMsg.content.trim()) {
      cancelEditing();
      return;
    }
    setSavingEdit(true);
    setChatError(null);
    try {
      const updated = await api.editMessage(activeChatId, editingMsg.id, trimmed);
      setMessages((prev) => prev.map((m) => (m.id === editingMsg.id ? updated : m)));
      setEditingMsg(null);
      setInput(draftBeforeEdit);
      setDraftBeforeEdit("");
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Не удалось обновить сообщение");
    } finally {
      setSavingEdit(false);
      setTimeout(() => composerRef.current?.focus(), 0);
    }
  }

  async function handleToggleReaction(msgId: string, emoji: string) {
    if (!activeChatId) return;
    setEmojiPickerMsgId(null);
    try {
      const updated = await api.toggleReaction(activeChatId, msgId, emoji);
      setMessages((prev) => prev.map((m) => (m.id === msgId ? updated : m)));
    } catch (err) {
      console.error(err);
    }
  }

  function handleCopyMessage(msg: ChatMessage) {
    navigator.clipboard?.writeText(msg.content).then(() => {
      setCopiedMsgId(msg.id);
      setTimeout(() => setCopiedMsgId(null), 1500);
    });
  }

  async function handleSend(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (whisperRecorderRef.current) {
      whisperRecorderRef.current.cancel();
      whisperRecorderRef.current = null;
      setIsRecording(false);
    }
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      recognitionRef.current = null;
      voiceBaseInputRef.current = "";
      setIsRecording(false);
      try {
        rec.stop();
      } catch {
        // ignore if already stopped
      }
    }
    if (editingMsg) {
      await handleSaveEditedMsg();
      return;
    }
    await sendTextMessage(input);
  }

  async function handleDeleteMemory(id: string) {
    try {
      await api.deleteMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      console.error(err);
    }
  }

  const activeChat = chats.find((c) => c.id === activeChatId) || null;
  const selectedTrace: TraceStep[] =
    messages.find((m) => m.id === selectedMsgId)?.trace_json || [];

  if (authLoading) {
    return (
      <div className="app-shell">
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span>AI Rag</span>
          </div>
        </header>
        <main className="workspace inspector-hidden">
          <aside className="chats-sidebar">
            <div className="chats-list">
              <div className="skeleton-chat-list">
                <div className="skeleton-chat-item" />
                <div className="skeleton-chat-item" />
                <div className="skeleton-chat-item" />
                <div className="skeleton-chat-item" />
              </div>
            </div>
          </aside>
          <section className="chat-panel">
            <div className="chat-messages">
              <div className="chat-messages-inner">
                <div className="skeleton-list">
                  <div className="skeleton-bubble user" />
                  <div className="skeleton-bubble assistant" />
                  <div className="skeleton-bubble user" />
                  <div className="skeleton-bubble assistant" />
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={setUser} />;
  }

  return (
    <div className="app-shell">
      <Topbar
        onSelectChatView={() => {
          setPageView("chat");
          setUrlChatId(activeChatId, true);
        }}
        onLogout={handleLogout}
      />

      {pageView === "board" ? (
        <BoardPage
          currentUsername={user.username}
          initialTaskId={boardTaskId}
          onInitialTaskHandled={() => setBoardTaskId(null)}
        />
      ) : pageView === "dm" ? (
        <DirectMessagesPage
          currentUsername={user.username}
          initialPeer={dmPeer}
          onUnreadTotalChange={setDmUnreadTotal}
          onOpenTask={(taskId) => setQuickTaskId(taskId)}
          onOpenUserProfile={(uname) => setViewingUsername(uname)}
        />
      ) : (
        <main
          className={`workspace ${
            !showInspector
              ? "inspector-hidden"
              : wideInspector
              ? "inspector-wide"
              : ""
          }`}
        >
          <ChatSidebar
            chats={chats}
            activeChatId={activeChatId}
            loading={loadingChats}
            onNewChat={handleNewChat}
            onSelectChat={(id) => selectChat(id)}
            onDeleteChat={handleDeleteChat}
          />

          <section
            className={`chat-panel ${isDraggingFiles ? "drag-active" : ""}`}
            onDragOver={(e) => {
              if (Array.from(e.dataTransfer.types).includes("Files")) {
                e.preventDefault();
                setIsDraggingFiles(true);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setIsDraggingFiles(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFiles(false);
              if (e.dataTransfer.files?.length) {
                handleAttachPhotos(e.dataTransfer.files);
              }
            }}
          >
            {isDraggingFiles && (
              <div className="drop-overlay" aria-hidden="true">
                <div className="drop-overlay-box">
                  <IconImage size={28} />
                  <span>Отпустите изображения, чтобы прикрепить их к сообщению</span>
                </div>
              </div>
            )}

            <div className="chat-header">
              <div className="chat-header-left">
                <h1 className="chat-header-title">
                  {activeChat?.title || "Новый чат"}
                </h1>
                {messages.length > 0 && (
                  <span className="pill mono">{messages.length} сообщ.</span>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <button
                  type="button"
                  className="ghost-btn compact"
                  onClick={() => {
                    setChatInfoTab("info");
                    setChatInfoOpen(true);
                  }}
                  title="Информация о чате, поиск, вложения и ссылки"
                >
                  <IconInfo size={13} />
                  <span>О чате</span>
                </button>
                {selectedTrace.length > 0 && !showInspector && (
                  <button
                    type="button"
                    className="ghost-btn compact"
                    onClick={() => {
                      setShowInspector(true);
                      setActiveTab("trace");
                    }}
                  >
                    <IconActivity size={13} />
                    <span>Показать трассировку</span>
                  </button>
                )}
              </div>
            </div>

            <div
              className="chat-messages"
              ref={messagesContainerRef}
              onScroll={handleChatScroll}
            >
              <div className="chat-messages-inner">
                {hasMoreMessages && !loadingChatMessages && (
                  <div className="load-older-bar">
                    <button
                      type="button"
                      className="load-older-btn"
                      onClick={loadOlderMessages}
                      disabled={loadingOlderMessages}
                    >
                      {loadingOlderMessages
                        ? "Загрузка ранних сообщений..."
                        : "Загрузить ранние сообщения"}
                    </button>
                  </div>
                )}

                {loadingChatMessages ? (
                  <div className="skeleton-list" aria-busy="true" aria-label="Загрузка сообщений">
                    <div className="skeleton-bubble user" />
                    <div className="skeleton-bubble assistant" />
                    <div className="skeleton-bubble user" />
                    <div className="skeleton-bubble assistant" />
                  </div>
                ) : messages.length === 0 ? (
                  <div className="empty-state-hero">
                    <div className="hero-icon">
                      <IconSparkles size={20} />
                    </div>
                    <h2>Привет, {user.username}</h2>
                    <p>
                      Задайте вопрос по документации компании, попросите найти или обновить
                      задачу, либо расскажите важные детали — ассистент сохранит их в памяти.
                    </p>
                    <div className="prompt-cards-grid">
                      {QUICK_PROMPTS.map((item) => (
                        <button
                          key={item.prompt}
                          type="button"
                          className="prompt-card"
                          onClick={() => sendTextMessage(item.prompt)}
                        >
                          <div className="prompt-card-title">{item.title}</div>
                          <div className="prompt-card-text">«{item.prompt}»</div>
                          <div className="prompt-card-desc">{item.desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((m) => {
                    const isTemp = m.id.startsWith("temp-");
                    const reactionsEntries = Object.entries(m.reactions || {}).filter(
                      ([, users]) => users.length > 0
                    );
                    const hasTrace = m.role === "assistant" && Boolean(m.trace_json?.length);
                    const isBeingEdited = editingMsg?.id === m.id;
                    return (
                      <div
                        key={m.id}
                        id={`chat-msg-${m.id}`}
                        className={`msg-wrap ${m.role} ${
                          highlightedMsgId === m.id ? "msg-jump-highlight" : ""
                        }`}
                      >
                        <div
                          className={`msg ${m.role} ${showInspector && m.role === "assistant" ? "clickable" : ""} ${
                            showInspector && m.id === selectedMsgId ? "selected" : ""
                          } ${isBeingEdited ? "editing" : ""}`}
                          onClick={() => {
                            if (m.role === "assistant" && showInspector) {
                              setSelectedMsgId(m.id);
                              setActiveTab("trace");
                            }
                          }}
                        >
                          {m.reply_to && (
                            <div className={`msg-reply-quote ${m.role}`}>
                              <strong>
                                {m.reply_to.role === "user" ? "Вы" : "AI Rag"}:
                              </strong>{" "}
                              {m.reply_to.content}
                            </div>
                          )}

                          {m.attachments && m.attachments.length > 0 && (
                            <div className="msg-attachments-grid">
                              {m.attachments.map((att, idx) => (
                                <img
                                  key={`${att.sha256}-${idx}`}
                                  src={att.url}
                                  alt="Вложение"
                                  className="msg-att-img"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setLightboxUrl(att.url);
                                  }}
                                />
                              ))}
                            </div>
                          )}

                          {m.role === "assistant" ? (
                            <MarkdownContent
                              content={m.content}
                              onOpenTask={(taskId) => setQuickTaskId(taskId)}
                              onOpenUserProfile={(uname) => setViewingUsername(uname)}
                            />
                          ) : (
                            <div className="msg-plain-text">{m.content}</div>
                          )}

                          <div className="msg-footer" title={formatFullDate(m.created_at)}>
                            {isBeingEdited && <span className="msg-editing-tag">редактируется</span>}
                            {m.edited_at && !isBeingEdited && <span>изменено</span>}
                            <span className="mono">{formatMsgTime(m.created_at)}</span>
                            {hasTrace && showInspector && (
                              <span className="mono">· {m.trace_json!.length} ш.</span>
                            )}
                          </div>
                        </div>

                        {reactionsEntries.length > 0 && (
                          <div className="reactions-row">
                            {reactionsEntries.map(([code, users]) => {
                              const reacted = users.includes(user.id);
                              return (
                                <button
                                  key={code}
                                  type="button"
                                  className={`reaction-pill ${reacted ? "active" : ""}`}
                                  onClick={() => handleToggleReaction(m.id, code)}
                                >
                                  <span>{CODE_TO_EMOJI[code] ?? code}</span>
                                  <span className="mono">{users.length}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {!isTemp && (
                          <div
                            className={`msg-actions-row ${
                              emojiPickerMsgId === m.id ? "open" : ""
                            }`}
                          >
                            <button
                              type="button"
                              className="msg-action-btn"
                              onClick={() => startReplyingMessage(m)}
                              title="Ответить"
                              aria-label="Ответить на сообщение"
                            >
                              <IconReply size={13} />
                              <span>Ответить</span>
                            </button>

                            <button
                              type="button"
                              className="msg-action-btn"
                              onClick={() => handleCopyMessage(m)}
                              title="Копировать текст"
                              aria-label="Копировать сообщение"
                            >
                              {copiedMsgId === m.id ? (
                                <IconCheck size={13} />
                              ) : (
                                <IconCopy size={13} />
                              )}
                              <span>{copiedMsgId === m.id ? "Скопировано" : "Копировать"}</span>
                            </button>

                            {m.role === "user" && (
                              <button
                                type="button"
                                className={`msg-action-btn ${isBeingEdited ? "active" : ""}`}
                                onClick={() =>
                                  isBeingEdited ? cancelEditing() : startEditingMessage(m)
                                }
                                title={isBeingEdited ? "Отменить редактирование" : "Редактировать"}
                                aria-label="Редактировать сообщение"
                              >
                                <IconEdit size={13} />
                                <span>{isBeingEdited ? "Отмена" : "Изменить"}</span>
                              </button>
                            )}

                            {hasTrace && (
                              <button
                                type="button"
                                className="msg-action-btn"
                                onClick={() => {
                                  setSelectedMsgId(m.id);
                                  setActiveTab("trace");
                                  setShowInspector(true);
                                }}
                                title="Открыть трассировку ответа"
                                aria-label="Открыть трассировку ответа"
                              >
                                <IconActivity size={13} />
                                <span>Trace ({m.trace_json!.length})</span>
                              </button>
                            )}

                            <button
                              type="button"
                              className="msg-action-btn"
                              onClick={() =>
                                setEmojiPickerMsgId((prev) => (prev === m.id ? null : m.id))
                              }
                              title="Добавить реакцию"
                              aria-label="Добавить реакцию"
                            >
                              <IconSmile size={13} />
                            </button>

                            {emojiPickerMsgId === m.id && (
                              <div className="emoji-picker-pop" role="menu">
                                {REACTION_OPTIONS.map((opt) => (
                                  <button
                                    key={opt.code}
                                    type="button"
                                    className="emoji-btn"
                                    onClick={() => handleToggleReaction(m.id, opt.code)}
                                    title={opt.label}
                                    aria-label={opt.label}
                                  >
                                    {opt.emoji}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
                {sending && (
                  <div className="msg-wrap assistant">
                    <div className="msg assistant">
                      <div className="typing-dots" aria-label="Агент печатает">
                        <span />
                        <span />
                        <span />
                      </div>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>
            </div>

            {chatError && (
              <div className="chat-error-wrap">
                <div className="error-banner" role="alert">
                  <span>{chatError}</span>
                  <button
                    type="button"
                    className="icon-btn-xs"
                    onClick={() => setChatError(null)}
                    aria-label="Скрыть ошибку"
                  >
                    <IconClose size={13} />
                  </button>
                </div>
              </div>
            )}

            <div className="chat-input-wrap">
              <div className={`composer-card ${editingMsg ? "is-editing" : ""}`}>
                {editingMsg && (
                  <div className="composer-context-bar edit-mode">
                    <div className="composer-context-left">
                      <span className="composer-context-icon edit">
                        <IconEdit size={13} />
                      </span>
                      <div className="composer-context-copy">
                        <span className="composer-context-label">Редактирование сообщения</span>
                        <span className="composer-context-preview">{editingMsg.content}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn-xs"
                      onClick={cancelEditing}
                      title="Отменить редактирование (Esc)"
                      aria-label="Отменить редактирование"
                    >
                      <IconClose size={14} />
                    </button>
                  </div>
                )}

                {!editingMsg && replyToMsg && (
                  <div className="composer-context-bar reply-mode">
                    <div className="composer-context-left">
                      <span className="composer-context-icon reply">
                        <IconReply size={13} />
                      </span>
                      <div className="composer-context-copy">
                        <span className="composer-context-label">
                          Ответ на {replyToMsg.role === "user" ? "ваше сообщение" : "AI Rag"}
                        </span>
                        <span className="composer-context-preview">{replyToMsg.content}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn-xs"
                      onClick={() => setReplyToMsg(null)}
                      title="Отменить ответ (Esc)"
                      aria-label="Отменить ответ"
                    >
                      <IconClose size={14} />
                    </button>
                  </div>
                )}

                {!editingMsg && pendingAttachments.length > 0 && (
                  <div className="attachments-compose-strip">
                    {pendingAttachments.map((att, idx) => (
                      <div key={`${att.sha256}-${idx}`} className="att-thumb-wrap">
                        <img src={att.url} alt="Предпросмотр вложения" />
                        {att.cached && (
                          <span className="att-cached-badge" title="Найдено в S3-кэше">
                            S3
                          </span>
                        )}
                        <button
                          type="button"
                          className="att-remove-btn"
                          onClick={() =>
                            setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))
                          }
                          title="Убрать фото"
                          aria-label="Убрать фото"
                        >
                          <IconClose size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <form className="chat-input-bar" onSubmit={handleSend}>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    className="sr-only"
                    onChange={(e) => {
                      if (e.target.files) handleAttachPhotos(e.target.files);
                      e.target.value = "";
                    }}
                  />

                  <textarea
                    ref={composerRef}
                    rows={1}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleSend();
                      }
                      if (e.key === "Escape" && editingMsg) {
                        e.preventDefault();
                        cancelEditing();
                      }
                    }}
                    onPaste={(e) => {
                      if (editingMsg) return;
                      const files = Array.from(e.clipboardData.files).filter((f) =>
                        f.type.startsWith("image/")
                      );
                      if (files.length > 0) {
                        e.preventDefault();
                        handleAttachPhotos(files);
                      }
                    }}
                    placeholder={
                      isRecording
                        ? "Говорите..."
                        : editingMsg
                        ? "Измените текст сообщения..."
                        : "Напишите сообщение..."
                    }
                    disabled={sending || savingEdit}
                    aria-label={editingMsg ? "Редактирование сообщения" : "Поле ввода сообщения"}
                  />

                  <div className="composer-toolbar">
                    <div className="composer-toolbar-left">
                      {!editingMsg && (
                        <button
                          type="button"
                          className="composer-icon-btn"
                          onClick={() => photoInputRef.current?.click()}
                          disabled={sending || uploadingPhotos || pendingAttachments.length >= 10}
                          title={`Прикрепить изображение (${pendingAttachments.length}/10)`}
                          aria-label="Прикрепить изображение"
                        >
                          {uploadingPhotos ? <IconLoader size={16} /> : <IconImage size={16} />}
                        </button>
                      )}

                      <button
                        type="button"
                        className={`composer-icon-btn ${isRecording ? "recording" : ""}`}
                        onClick={toggleVoiceInput}
                        disabled={sending || savingEdit || isTranscribing || !speechSupported}
                        title={
                          !speechSupported
                            ? "Запись голоса не поддерживается в этом браузере"
                            : isTranscribing
                            ? "Распознавание речи через Whisper..."
                            : isRecording
                            ? "Остановить запись"
                            : "Голосовой ввод (Whisper)"
                        }
                        aria-label={isRecording ? "Остановить запись" : "Голосовой ввод"}
                      >
                        {isTranscribing ? (
                          <IconLoader size={15} />
                        ) : isRecording ? (
                          <IconStop size={15} />
                        ) : (
                          <IconMic size={16} />
                        )}
                      </button>

                      <span className="composer-shortcut-hint">
                        {editingMsg
                          ? "Enter — сохранить · Esc — отмена"
                          : "Enter — отправить · Shift+Enter — перенос · Ctrl+V — фото"}
                      </span>
                    </div>

                    <div className="composer-toolbar-right">
                      {editingMsg && (
                        <button
                          type="button"
                          className="ghost-btn compact"
                          onClick={cancelEditing}
                          disabled={savingEdit}
                        >
                          Отмена
                        </button>
                      )}
                      <button
                        type="submit"
                        className={`primary-btn send-btn ${editingMsg ? "save-mode" : ""}`}
                        disabled={
                          sending ||
                          savingEdit ||
                          uploadingPhotos ||
                          (!input.trim() && (editingMsg ? true : pendingAttachments.length === 0))
                        }
                      >
                        {editingMsg ? (
                          <>
                            {savingEdit ? <IconLoader size={14} /> : <IconCheck size={14} />}
                            <span>{savingEdit ? "Сохранение..." : "Сохранить"}</span>
                          </>
                        ) : (
                          <>
                            <IconSend size={14} />
                            <span>Отправить</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </div>
          </section>

          {showInspector && (
            <InspectorPanel
              activeTab={activeTab}
              onTabChange={setActiveTab}
              wide={wideInspector}
              onToggleWide={toggleWideInspector}
              selectedTrace={selectedTrace}
              tools={tools}
              memoryNs={memoryNs}
              username={user.username}
              memories={memories}
              onDeleteMemory={handleDeleteMemory}
              docs={docs}
              onDocsUpdated={setDocs}
              onRefreshSideData={refreshSideData}
            />
          )}
        </main>
      )}

      {pageView === "board" && (
        <FloatingAiBubble
          onProfileUpdated={() => api.me().then(setUser).catch(() => {})}
          onOpenTask={(taskId) => setQuickTaskId(taskId)}
          onOpenUserProfile={(uname) => setViewingUsername(uname)}
        />
      )}

      {showProfileModal && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfileModal(false)}
          onUpdated={(updatedUser) => setUser(updatedUser)}
        />
      )}

      {quickTaskId !== null && (
        <TaskQuickViewModal
          taskId={quickTaskId}
          currentUsername={user.username}
          onClose={() => setQuickTaskId(null)}
          onOpenUserProfile={(uname) => setViewingUsername(uname)}
          onOpenOnBoard={(id) => {
            setQuickTaskId(null);
            window.history.pushState(null, "", `/board?task=${id}`);
            setBoardTaskId(id);
            setPageView("board");
          }}
        />
      )}

      {viewingUsername && (
        <UserProfileViewerModal
          username={viewingUsername}
          onClose={() => setViewingUsername(null)}
          onMessageUser={
            viewingUsername !== user.username
              ? (uname) => {
                  setDmPeer(uname);
                  setPageView("dm");
                  window.history.pushState(null, "", "/dm");
                }
              : undefined
          }
        />
      )}

      <ChatInfoDrawer
        open={chatInfoOpen && pageView === "chat"}
        chatKind="chat"
        chatKey={activeChatId}
        initialTab={chatInfoTab}
        title={activeChat?.title || "Новый чат"}
        subtitle="Чат с AI ассистентом"
        onClose={() => setChatInfoOpen(false)}
        onJumpToMessage={(id) => {
          const sid = String(id);
          setHighlightedMsgId(sid);
          const el = document.getElementById(`chat-msg-${sid}`);
          el?.scrollIntoView({ behavior: "smooth", block: "center" });
          setTimeout(() => setHighlightedMsgId(null), 2200);
        }}
        onPreviewImage={(url) => setLightboxUrl(url)}
        onOpenTask={(taskId) => setQuickTaskId(taskId)}
      />

      {lightboxUrl && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Просмотр изображения"
          onClick={() => setLightboxUrl(null)}
        >
          <div className="lightbox-wrap" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="lightbox-download"
              onClick={() => downloadAttachment(lightboxUrl)}
              title="Скачать изображение"
              aria-label="Скачать изображение"
            >
              <IconDownload size={16} />
              <span>Скачать</span>
            </button>
            <button
              type="button"
              className="lightbox-close"
              onClick={() => setLightboxUrl(null)}
              aria-label="Закрыть просмотр"
            >
              <IconClose size={18} />
            </button>
            <img src={lightboxUrl} alt="Просмотр вложения" className="lightbox-img" />
          </div>
        </div>
      )}
    </div>
  );
}
