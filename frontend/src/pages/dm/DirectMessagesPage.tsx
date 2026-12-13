import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";
import { api, getStoredToken } from "../../shared/api/client";
import {
  IconCheck,
  IconClose,
  IconCopy,
  IconDownload,
  IconEdit,
  IconImage,
  IconInfo,
  IconKanban,
  IconLoader,
  IconReply,
  IconSearch,
  IconSend,
  IconSmile,
  IconTrash,
} from "../../shared/ui/Icons";
import { MarkdownContent } from "../../shared/ui/MarkdownContent";
import { BoardTask, ChatAttachment, DmConversation, DmMessage } from "../../shared/types";
import { downloadAttachment, prepareAndUploadPhotos } from "../../shared/lib/media";
import { ChatInfoDrawer, ChatInfoTab } from "../../widgets/chat-info/ChatInfoDrawer";

interface DirectMessagesProps {
  currentUsername: string;
  initialPeer?: string | null;
  onOpenTask: (taskId: number) => void;
  onOpenUserProfile: (username: string) => void;
  onUnreadTotalChange?: (total: number) => void;
}

const DM_EMOJIS = ["👍", "❤️", "🔥", "😂", "🎉", "👀"];

const STATUS_LABELS: Record<string, string> = {
  todo: "К выполнению",
  in_progress: "В работе",
  review: "На ревью",
  done: "Готово",
};

const PRIORITY_LABELS: Record<string, string> = {
  high: "Высокий",
  medium: "Средний",
  low: "Низкий",
};

function formatDmTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function DirectMessagesPage({
  currentUsername,
  initialPeer,
  onOpenTask,
  onOpenUserProfile,
  onUnreadTotalChange,
}: DirectMessagesProps) {
  const [conversations, setConversations] = useState<DmConversation[]>([]);
  const [selectedPeer, setSelectedPeer] = useState<string | null>(initialPeer || null);
  const [messages, setMessages] = useState<DmMessage[]>([]);
  const [firstUnreadId, setFirstUnreadId] = useState<number | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingChat, setLoadingChat] = useState(false);

  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const [boardTasks, setBoardTasks] = useState<BoardTask[]>([]);
  const [selectedTaskIds, setSelectedTaskIds] = useState<number[]>([]);
  const [showTaskPicker, setShowTaskPicker] = useState(false);

  const [replyTo, setReplyTo] = useState<DmMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<DmMessage | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<DmMessage | null>(null);
  const [emojiPickerMsgId, setEmojiPickerMsgId] = useState<number | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<number | null>(null);
  const [peerTyping, setPeerTyping] = useState(false);

  // Telegram-style #task and @user autocomplete state
  const [acMode, setAcMode] = useState<"task" | "user" | null>(null);
  const [acQuery, setAcQuery] = useState("");
  const [acStartIdx, setAcStartIdx] = useState<number>(0);
  const [acIndex, setAcIndex] = useState<number>(0);

  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const [dmInfoOpen, setDmInfoOpen] = useState(false);
  const [dmInfoTab, setDmInfoTab] = useState<ChatInfoTab>("info");
  const [highlightedMsgId, setHighlightedMsgId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const selectedPeerRef = useRef<string | null>(selectedPeer);
  selectedPeerRef.current = selectedPeer;

  const loadConversations = useCallback(async () => {
    try {
      const list = await api.getDmConversations();
      setConversations(list);
      const totalUnread = list.reduce((acc, c) => acc + (c.unread_count || 0), 0);
      onUnreadTotalChange?.(totalUnread);
      if (!selectedPeerRef.current && list.length > 0) {
        setSelectedPeer(list[0].username);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось загрузить список коллег");
    } finally {
      setLoadingList(false);
    }
  }, [onUnreadTotalChange]);

  const loadMessages = useCallback(
    async (peer: string) => {
      setLoadingChat(true);
      setError(null);
      try {
        const res = await api.getDmMessages(peer, 100);
        const unread = res.messages.find(
          (m) => m.recipient_username === currentUsername && !m.read_at
        );
        setFirstUnreadId(unread ? unread.id : null);
        setMessages(res.messages);
        if (unread) {
          await api.markDmRead(peer);
          setConversations((prev) => {
            const next = prev.map((c) =>
              c.username === peer ? { ...c, unread_count: 0 } : c
            );
            onUnreadTotalChange?.(next.reduce((acc, c) => acc + (c.unread_count || 0), 0));
            return next;
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось загрузить сообщения");
      } finally {
        setLoadingChat(false);
      }
    },
    [currentUsername, onUnreadTotalChange]
  );

  useEffect(() => {
    loadConversations();
    api.getBoardTasks({ sort: "newest" }).then(setBoardTasks).catch(() => {});
  }, [loadConversations]);

  useEffect(() => {
    if (initialPeer) {
      setSelectedPeer(initialPeer);
    }
  }, [initialPeer]);

  useEffect(() => {
    if (!selectedPeer) return;
    setReplyTo(null);
    setEditingMsg(null);
    setPeerTyping(false);
    loadMessages(selectedPeer);
  }, [selectedPeer, loadMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, selectedPeer]);

  useEffect(() => {
    const token = getStoredToken();
    const socket = io({
      path: "/dm-socket.io",
      auth: { token: token || "" },
      transports: ["websocket", "polling"],
    });
    socketRef.current = socket;

    socket.on("dm:message", (msg: DmMessage) => {
      const peer =
        msg.sender_username === currentUsername ? msg.recipient_username : msg.sender_username;
      const isActivePeer = selectedPeerRef.current === peer;

      if (isActivePeer) {
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        if (msg.recipient_username === currentUsername) {
          api.markDmRead(peer).catch(() => {});
        }
      }

      setConversations((prev) => {
        const next = prev.map((c) => {
          if (c.username !== peer) return c;
          const incUnread =
            msg.recipient_username === currentUsername && !isActivePeer ? 1 : 0;
          return {
            ...c,
            unread_count: isActivePeer ? 0 : (c.unread_count || 0) + incUnread,
            last_message: msg,
          };
        });
        next.sort((a, b) => {
          const ta = a.last_message ? new Date(a.last_message.created_at).getTime() : 0;
          const tb = b.last_message ? new Date(b.last_message.created_at).getTime() : 0;
          if (tb !== ta) return tb - ta;
          return a.username.localeCompare(b.username);
        });
        onUnreadTotalChange?.(next.reduce((acc, c) => acc + (c.unread_count || 0), 0));
        return next;
      });
    });

    socket.on("dm:updated", (updated: DmMessage) => {
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setConversations((prev) =>
        prev.map((c) =>
          c.last_message && c.last_message.id === updated.id
            ? { ...c, last_message: updated }
            : c
        )
      );
    });

    socket.on("dm:deleted", ({ id }: { id: number }) => {
      setMessages((prev) => prev.filter((m) => m.id !== id));
      loadConversations();
    });

    socket.on(
      "dm:reaction",
      ({ id, reactions }: { id: number; reactions: Record<string, string[]> }) => {
        setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, reactions } : m)));
      }
    );

    socket.on(
      "dm:read",
      ({ reader_username, peer_username }: { reader_username: string; peer_username: string }) => {
        if (peer_username === currentUsername && selectedPeerRef.current === reader_username) {
          const nowIso = new Date().toISOString();
          setMessages((prev) =>
            prev.map((m) =>
              m.sender_username === currentUsername && !m.read_at
                ? { ...m, read_at: nowIso }
                : m
            )
          );
        }
      }
    );

    socket.on("dm:typing", ({ from, typing }: { from: string; typing: boolean }) => {
      if (selectedPeerRef.current === from) {
        setPeerTyping(typing);
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [currentUsername, loadConversations]);

  // Autocomplete candidates (# tasks or @ colleagues)
  const acItems = useMemo(() => {
    const q = acQuery.toLowerCase();
    if (acMode === "task") {
      return boardTasks
        .filter(
          (t) =>
            String(t.id).includes(q) ||
            t.title.toLowerCase().includes(q)
        )
        .slice(0, 8);
    }
    if (acMode === "user") {
      return conversations
        .filter((c) => c.username.toLowerCase().includes(q))
        .slice(0, 8);
    }
    return [];
  }, [acMode, acQuery, boardTasks, conversations]);

  function handleInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const val = e.target.value;
    setInput(val);

    if (selectedPeer && socketRef.current) {
      socketRef.current.emit("dm:typing", {
        from: currentUsername,
        to: selectedPeer,
        typing: val.length > 0,
      });
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = window.setTimeout(() => {
        socketRef.current?.emit("dm:typing", {
          from: currentUsername,
          to: selectedPeer,
          typing: false,
        });
      }, 2000);
    }

    const cursor = e.target.selectionStart ?? val.length;
    const before = val.slice(0, cursor);
    const taskMatch = before.match(/(?:^|\s)#([^\s]*)$/);
    const userMatch = before.match(/(?:^|\s)@([^\s]*)$/);
    if (taskMatch) {
      setAcMode("task");
      setAcQuery(taskMatch[1]);
      setAcStartIdx(before.lastIndexOf("#"));
      setAcIndex(0);
    } else if (userMatch) {
      setAcMode("user");
      setAcQuery(userMatch[1]);
      setAcStartIdx(before.lastIndexOf("@"));
      setAcIndex(0);
    } else {
      setAcMode(null);
    }
  }

  function applyAutocomplete(item: BoardTask | DmConversation) {
    const cursor = inputRef.current?.selectionStart ?? input.length;
    const prefix = input.slice(0, acStartIdx);
    const suffix = input.slice(cursor);
    if (acMode === "task" && "title" in item) {
      const next = `${prefix}#${item.id} ${suffix}`;
      setInput(next);
      setSelectedTaskIds((prev) =>
        prev.includes(item.id) || prev.length >= 5 ? prev : [...prev, item.id]
      );
    } else if (acMode === "user" && "username" in item) {
      const next = `${prefix}@${item.username} ${suffix}`;
      setInput(next);
    }
    setAcMode(null);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!acMode || acItems.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAcIndex((i) => (i + 1) % acItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setAcIndex((i) => (i - 1 + acItems.length) % acItems.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      applyAutocomplete(acItems[acIndex] || acItems[0]);
    } else if (e.key === "Escape") {
      setAcMode(null);
    }
  }

  async function handleFileSelect(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploadingPhotos(true);
    setError(null);
    try {
      const res = await prepareAndUploadPhotos(files, attachments.length, 5);
      setAttachments((prev) => [...prev, ...res.attachments].slice(0, 5));
      if (res.warning) setError(res.warning);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки фото");
    } finally {
      setUploadingPhotos(false);
      if (photoInputRef.current) photoInputRef.current.value = "";
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPeer || sending) return;
    const text = input.trim();

    if (editingMsg) {
      if (!text && editingMsg.attachments.length === 0 && editingMsg.task_refs.length === 0) return;
      setSending(true);
      setError(null);
      try {
        const updated = await api.editDmMessage(editingMsg.id, text);
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        setEditingMsg(null);
        setInput("");
        loadConversations();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Не удалось изменить сообщение");
      } finally {
        setSending(false);
      }
      return;
    }

    if (!text && attachments.length === 0 && selectedTaskIds.length === 0) return;

    setSending(true);
    setError(null);
    try {
      const saved = await api.sendDmMessage(selectedPeer, {
        content: text,
        attachments,
        task_ids: selectedTaskIds,
        reply_to_id: replyTo?.id ?? null,
      });
      setMessages((prev) => (prev.some((m) => m.id === saved.id) ? prev : [...prev, saved]));
      setInput("");
      setAttachments([]);
      setSelectedTaskIds([]);
      setReplyTo(null);
      setShowTaskPicker(false);
      setFirstUnreadId(null);
      socketRef.current?.emit("dm:typing", {
        from: currentUsername,
        to: selectedPeer,
        typing: false,
      });
      loadConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отправить сообщение");
    } finally {
      setSending(false);
    }
  }

  async function handleDelete(msgId: number) {
    try {
      await api.deleteDmMessage(msgId);
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
      loadConversations();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось удалить сообщение");
    }
  }

  async function handleToggleReaction(msgId: number, emoji: string) {
    setEmojiPickerMsgId(null);
    try {
      const updated = await api.toggleDmReaction(msgId, emoji);
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось поставить реакцию");
    }
  }

  async function handleForwardTo(targetPeer: string) {
    if (!forwardingMsg) return;
    try {
      await api.forwardDmMessage(targetPeer, forwardingMsg.id);
      setForwardingMsg(null);
      setSelectedPeer(targetPeer);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось переслать сообщение");
    }
  }

  const activePeerInfo = conversations.find((c) => c.username === selectedPeer) || null;

  return (
    <div className="dm-layout">
      <aside className="dm-sidebar">
        <div className="dm-sidebar-header">
          <span>Коллеги</span>
          <span className="pill mono">{conversations.length}</span>
        </div>

        {loadingList ? (
          <div className="dm-empty-state">
            <IconLoader size={16} />
            <span>Загрузка...</span>
          </div>
        ) : conversations.length === 0 ? (
          <div className="dm-empty-state">Нет других пользователей</div>
        ) : (
          <div className="dm-peer-list">
            {conversations.map((c) => {
              const isActive = c.username === selectedPeer;
              return (
                <button
                  key={c.username}
                  type="button"
                  className={`dm-peer-item ${isActive ? "active" : ""}`}
                  onClick={() => setSelectedPeer(c.username)}
                >
                  <div className="dm-peer-avatar">
                    {c.avatar_url && !failedAvatars[c.avatar_url] ? (
                      <img
                        src={c.avatar_url}
                        alt={c.username}
                        className="avatar-img"
                        onError={() =>
                          setFailedAvatars((prev) => ({ ...prev, [c.avatar_url!]: true }))
                        }
                      />
                    ) : (
                      <span>{c.username.slice(0, 2).toUpperCase()}</span>
                    )}
                  </div>
                  <div className="dm-peer-meta">
                    <div className="dm-peer-top">
                      <span className="dm-peer-name">@{c.username}</span>
                      {c.unread_count > 0 && (
                        <span className="dm-unread-badge">{c.unread_count}</span>
                      )}
                    </div>
                    <div className="dm-peer-sub">
                      {c.last_message
                        ? `${c.last_message.sender_username === currentUsername ? "Вы: " : ""}${
                            c.last_message.content ||
                            (c.last_message.task_refs?.length
                              ? `Задача #${c.last_message.task_refs[0].id}`
                              : "Вложение")
                          }`
                        : c.position || "Нажмите, чтобы написать"}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </aside>

      <section className="dm-chat-pane">
        {!selectedPeer ? (
          <div className="dm-empty-state">Выберите коллегу для переписки</div>
        ) : (
          <>
            <div className="dm-chat-header">
              <div className="dm-chat-peer-info">
                <div className="dm-peer-avatar" style={{ width: 30, height: 30, fontSize: 11 }}>
                  {activePeerInfo?.avatar_url && !failedAvatars[activePeerInfo.avatar_url] ? (
                    <img
                      src={activePeerInfo.avatar_url}
                      alt={selectedPeer}
                      className="avatar-img"
                      onError={() =>
                        setFailedAvatars((prev) => ({ ...prev, [activePeerInfo.avatar_url!]: true }))
                      }
                    />
                  ) : (
                    <span>{selectedPeer.slice(0, 2).toUpperCase()}</span>
                  )}
                </div>
                <button
                  type="button"
                  className="mention-tag-btn"
                  style={{ fontWeight: 700, fontSize: 15 }}
                  onClick={() => onOpenUserProfile(selectedPeer)}
                >
                  @{selectedPeer}
                </button>
                {activePeerInfo?.position && (
                  <span className="badge info">{activePeerInfo.position}</span>
                )}
                {activePeerInfo?.department && (
                  <span className="badge">{activePeerInfo.department}</span>
                )}
                {peerTyping && (
                  <span className="dm-typing-indicator">печатает...</span>
                )}
              </div>
              <div className="dm-header-hints">
                <button
                  type="button"
                  className="ghost-btn compact"
                  onClick={() => {
                    setDmInfoTab("info");
                    setDmInfoOpen(true);
                  }}
                  title="Информация о чате, поиск, вложения и ссылки"
                >
                  <IconInfo size={13} />
                  <span>О чате</span>
                </button>
              </div>
            </div>

            {error && (
              <div className="error-banner" style={{ margin: "10px 16px 0" }}>
                {error}
              </div>
            )}

            <div className="dm-messages-scroll">
              <div className="dm-messages-inner">
              {loadingChat ? (
                <div className="dm-empty-state">
                  <IconLoader size={16} />
                  <span>Загрузка сообщений...</span>
                </div>
              ) : messages.length === 0 ? (
                <div className="dm-empty-hero">
                  <div className="dm-peer-avatar" style={{ width: 52, height: 52, fontSize: 18 }}>
                    {activePeerInfo?.avatar_url && !failedAvatars[activePeerInfo.avatar_url] ? (
                      <img
                        src={activePeerInfo.avatar_url}
                        alt={selectedPeer}
                        className="avatar-img"
                        onError={() =>
                          setFailedAvatars((prev) => ({
                            ...prev,
                            [activePeerInfo.avatar_url!]: true,
                          }))
                        }
                      />
                    ) : (
                      <span>{selectedPeer.slice(0, 2).toUpperCase()}</span>
                    )}
                  </div>
                  <h3>Диалог с @{selectedPeer}</h3>
                  <p>
                    Напишите сообщение, прикрепите фото или введите <code>#</code>, чтобы
                    быстро прикрепить задачу с доски.
                  </p>
                </div>
              ) : (
                messages.map((m) => {
                  const isMine = m.sender_username === currentUsername;
                  const reactionEntries = Object.entries(m.reactions || {}).filter(
                    ([, users]) => Array.isArray(users) && users.length > 0
                  );
                  const isBeingEdited = editingMsg?.id === m.id;

                  return (
                    <React.Fragment key={m.id}>
                      {firstUnreadId === m.id && (
                        <div className="dm-unread-divider">
                          <span>Непрочитанные сообщения</span>
                        </div>
                      )}
                      <div
                        id={`dm-msg-${m.id}`}
                        className={`dm-msg-wrap ${isMine ? "mine" : "theirs"} ${
                          highlightedMsgId === m.id ? "msg-jump-highlight" : ""
                        }`}
                      >
                        <div
                          className={`dm-bubble ${isMine ? "mine" : "theirs"} ${
                            isBeingEdited ? "editing" : ""
                          }`}
                        >
                          {m.forwarded_from && (
                            <div className="dm-forwarded-banner">
                              <span className="dm-forwarded-icon" aria-hidden="true">
                                ↪
                              </span>
                              <span className="dm-forwarded-label">Переслано от</span>
                              <button
                                type="button"
                                className="mention-tag-btn dm-forwarded-author"
                                onClick={() => onOpenUserProfile(m.forwarded_from!)}
                              >
                                @{m.forwarded_from}
                              </button>
                            </div>
                          )}

                          {m.reply_preview && (
                            <div className="dm-reply-quote">
                              <strong>@{m.reply_preview.sender_username}:</strong>{" "}
                              {m.reply_preview.content}
                            </div>
                          )}

                          {!isMine && !m.forwarded_from && (
                            <button
                              type="button"
                              className="mention-tag-btn dm-sender-tag"
                              onClick={() => onOpenUserProfile(m.sender_username)}
                            >
                              @{m.sender_username}
                            </button>
                          )}

                          {m.attachments?.length > 0 && (
                            <div className="msg-attachments-grid" style={{ marginBottom: 6 }}>
                              {m.attachments.map((att, idx) => (
                                <img
                                  key={`${m.id}-att-${idx}`}
                                  src={att.url}
                                  alt="Вложение"
                                  className="msg-att-img"
                                  onClick={() => setLightboxUrl(att.url)}
                                />
                              ))}
                            </div>
                          )}

                          {m.content && (
                            <MarkdownContent
                              content={m.content}
                              onOpenTask={onOpenTask}
                              onOpenUserProfile={onOpenUserProfile}
                            />
                          )}

                          {m.task_refs?.length > 0 && (
                            <div className="dm-task-cards">
                              {m.task_refs.map((tr) => (
                                <button
                                  key={`${m.id}-task-${tr.id}`}
                                  type="button"
                                  className="dm-task-card"
                                  onClick={() => onOpenTask(tr.id)}
                                >
                                  <span className={`dm-task-dot status-${tr.status}`} />
                                  <span className="mono dm-task-id">#{tr.id}</span>
                                  <span className="dm-task-card-title">{tr.title}</span>
                                  <span className="dm-task-card-meta">
                                    {STATUS_LABELS[tr.status] || tr.status} ·{" "}
                                    {PRIORITY_LABELS[tr.priority] || tr.priority}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="msg-footer">
                            {isBeingEdited && (
                              <span className="msg-editing-tag">редактируется</span>
                            )}
                            {m.edited_at && !isBeingEdited && <span>изменено</span>}
                            <span className="mono">{formatDmTime(m.created_at)}</span>
                            {isMine && (
                              <span
                                className={`dm-read-check ${m.read_at ? "read" : ""}`}
                                title={m.read_at ? "Прочитано" : "Доставлено"}
                              >
                                {m.read_at ? "✓✓" : "✓"}
                              </span>
                            )}
                          </div>
                        </div>

                        {reactionEntries.length > 0 && (
                          <div className="reactions-row">
                            {reactionEntries.map(([emoji, users]) => {
                              const reacted = users.includes(currentUsername);
                              return (
                                <button
                                  key={emoji}
                                  type="button"
                                  className={`reaction-pill ${reacted ? "active" : ""}`}
                                  onClick={() => handleToggleReaction(m.id, emoji)}
                                >
                                  <span>{emoji}</span>
                                  <span className="mono">{users.length}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        <div
                          className={`dm-actions-bar ${
                            emojiPickerMsgId === m.id ? "open" : ""
                          }`}
                        >
                          <button
                            type="button"
                            className="msg-action-btn"
                            onClick={() => {
                              setEditingMsg(null);
                              setReplyTo(m);
                              inputRef.current?.focus();
                            }}
                          >
                            <IconReply size={13} />
                            <span>Ответить</span>
                          </button>

                          <button
                            type="button"
                            className="msg-action-btn"
                            onClick={() => setForwardingMsg(m)}
                          >
                            <IconSend size={12} />
                            <span>Переслать</span>
                          </button>

                          <button
                            type="button"
                            className="msg-action-btn"
                            onClick={() => {
                              navigator.clipboard?.writeText(m.content || "");
                              setCopiedMsgId(m.id);
                              setTimeout(() => setCopiedMsgId(null), 1500);
                            }}
                          >
                            {copiedMsgId === m.id ? (
                              <IconCheck size={13} />
                            ) : (
                              <IconCopy size={13} />
                            )}
                            <span>{copiedMsgId === m.id ? "Скопировано" : "Копировать"}</span>
                          </button>

                          <div style={{ position: "relative" }}>
                            <button
                              type="button"
                              className="msg-action-btn"
                              onClick={() =>
                                setEmojiPickerMsgId((cur) => (cur === m.id ? null : m.id))
                              }
                            >
                              <IconSmile size={13} />
                              <span>Реакция</span>
                            </button>
                            {emojiPickerMsgId === m.id && (
                              <div className="emoji-picker">
                                {DM_EMOJIS.map((em) => (
                                  <button
                                    key={em}
                                    type="button"
                                    className="emoji-opt"
                                    onClick={() => handleToggleReaction(m.id, em)}
                                  >
                                    {em}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          {isMine && (
                            <>
                              <button
                                type="button"
                                className={`msg-action-btn ${isBeingEdited ? "active" : ""}`}
                                onClick={() => {
                                  if (isBeingEdited) {
                                    setEditingMsg(null);
                                    setInput("");
                                  } else {
                                    setReplyTo(null);
                                    setEditingMsg(m);
                                    setInput(m.content);
                                    inputRef.current?.focus();
                                  }
                                }}
                              >
                                <IconEdit size={13} />
                                <span>{isBeingEdited ? "Отмена" : "Изменить"}</span>
                              </button>

                              <button
                                type="button"
                                className="msg-action-btn"
                                onClick={() => handleDelete(m.id)}
                              >
                                <IconTrash size={13} />
                                <span>Удалить</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}
              <div ref={messagesEndRef} />
              </div>
            </div>

            <form className="dm-composer" onSubmit={handleSend}>
              <div className="dm-composer-inner" style={{ position: "relative" }}>
              {acMode && acItems.length > 0 && (
                <div className="dm-autocomplete">
                  <div className="dm-autocomplete-head">
                    {acMode === "task" ? "Выберите задачу (#)" : "Упомянуть коллегу (@)"}
                  </div>
                  {acItems.map((item, idx) => {
                    const active = idx === acIndex;
                    if (acMode === "task" && "title" in item) {
                      return (
                        <button
                          key={`ac-t-${item.id}`}
                          type="button"
                          className={`dm-autocomplete-item ${active ? "active" : ""}`}
                          onClick={() => applyAutocomplete(item)}
                        >
                          <IconKanban size={13} />
                          <span className="mono">#{item.id}</span>
                          <span>{item.title}</span>
                        </button>
                      );
                    }
                    if (acMode === "user" && "username" in item) {
                      return (
                        <button
                          key={`ac-u-${item.username}`}
                          type="button"
                          className={`dm-autocomplete-item ${active ? "active" : ""}`}
                          onClick={() => applyAutocomplete(item)}
                        >
                          <span style={{ fontWeight: 600 }}>@{item.username}</span>
                          {item.position && <span className="muted-meta">{item.position}</span>}
                        </button>
                      );
                    }
                    return null;
                  })}
                </div>
              )}

              {(replyTo || editingMsg) && (
                <div className="dm-context-bar">
                  <div className="dm-context-text">
                    {editingMsg ? (
                      <>
                        <strong>Редактирование:</strong> {editingMsg.content}
                      </>
                    ) : replyTo ? (
                      <>
                        <strong>Ответ @{replyTo.sender_username}:</strong>{" "}
                        {replyTo.content || "Вложение"}
                      </>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      setReplyTo(null);
                      if (editingMsg) {
                        setEditingMsg(null);
                        setInput("");
                      }
                    }}
                  >
                    <IconClose size={13} />
                  </button>
                </div>
              )}

              {(attachments.length > 0 || selectedTaskIds.length > 0) && (
                <div className="dm-pending-bar">
                  {attachments.map((att, idx) => (
                    <div key={idx} className="dm-pending-chip">
                      <img src={att.url} alt="" className="dm-pending-thumb" />
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <IconClose size={12} />
                      </button>
                    </div>
                  ))}
                  {selectedTaskIds.map((tid) => {
                    const t = boardTasks.find((x) => x.id === tid);
                    return (
                      <div key={`t-${tid}`} className="dm-pending-chip">
                        <IconKanban size={12} />
                        <span>#{tid} {t?.title ? t.title.slice(0, 24) : ""}</span>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() =>
                            setSelectedTaskIds((prev) => prev.filter((id) => id !== tid))
                          }
                        >
                          <IconClose size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {showTaskPicker && (
                <div className="dm-task-picker">
                  <div className="dm-task-picker-head">
                    <span>Прикрепить задачу (до 5)</span>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setShowTaskPicker(false)}
                    >
                      <IconClose size={13} />
                    </button>
                  </div>
                  <div className="dm-task-picker-list">
                    {boardTasks.map((t) => {
                      const picked = selectedTaskIds.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          className={`dm-task-picker-item ${picked ? "picked" : ""}`}
                          onClick={() => {
                            setSelectedTaskIds((prev) =>
                              picked
                                ? prev.filter((id) => id !== t.id)
                                : prev.length < 5
                                ? [...prev, t.id]
                                : prev
                            );
                          }}
                        >
                          <span className="mono">#{t.id}</span>
                          <span>{t.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="dm-composer-row">
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => handleFileSelect(e.target.files)}
                />
                {!editingMsg && (
                  <>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={uploadingPhotos || attachments.length >= 5}
                      onClick={() => photoInputRef.current?.click()}
                      title="Прикрепить фото"
                    >
                      {uploadingPhotos ? <IconLoader size={16} /> : <IconImage size={16} />}
                    </button>
                    <button
                      type="button"
                      className={`icon-btn ${showTaskPicker ? "active" : ""}`}
                      onClick={() => setShowTaskPicker((v) => !v)}
                      title="Прикрепить задачу"
                    >
                      <IconKanban size={16} />
                    </button>
                  </>
                )}
                <input
                  ref={inputRef}
                  type="text"
                  className="dm-input"
                  placeholder={
                    editingMsg
                      ? "Изменить сообщение..."
                      : `Написать @${selectedPeer}... (# задача, @ коллега)`
                  }
                  value={input}
                  onChange={handleInputChange}
                  onKeyDown={handleInputKeyDown}
                />
                <button
                  type="submit"
                  className="primary-btn icon-only dm-send-btn"
                  disabled={
                    sending ||
                    (!input.trim() && attachments.length === 0 && selectedTaskIds.length === 0)
                  }
                  title="Отправить"
                >
                  {sending ? <IconLoader size={15} /> : <IconSend size={15} />}
                </button>
              </div>
              </div>
            </form>
          </>
        )}
      </section>

      {forwardingMsg && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setForwardingMsg(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
            <div className="modal-header">
              <div className="modal-title-row">
                <span style={{ fontWeight: 700 }}>Переслать сообщение</span>
              </div>
              <button type="button" className="icon-btn" onClick={() => setForwardingMsg(null)}>
                <IconClose size={16} />
              </button>
            </div>
            <div className="dm-forward-preview">
              {forwardingMsg.content || "Вложение / Задача"}
            </div>
            <div className="dm-forward-list">
              {conversations.map((c) => (
                <button
                  key={`fwd-${c.username}`}
                  type="button"
                  className="dm-peer-item"
                  onClick={() => handleForwardTo(c.username)}
                >
                  <div className="dm-peer-avatar">
                    {c.avatar_url && !failedAvatars[c.avatar_url] ? (
                      <img
                        src={c.avatar_url}
                        alt={c.username}
                        className="avatar-img"
                        onError={() =>
                          setFailedAvatars((prev) => ({ ...prev, [c.avatar_url!]: true }))
                        }
                      />
                    ) : (
                      <span>{c.username.slice(0, 2).toUpperCase()}</span>
                    )}
                  </div>
                  <div className="dm-peer-meta">
                    <div className="dm-peer-name">@{c.username}</div>
                    {c.position && <div className="dm-peer-sub">{c.position}</div>}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <ChatInfoDrawer
        open={dmInfoOpen && Boolean(selectedPeer)}
        chatKind="dm"
        chatKey={selectedPeer}
        initialTab={dmInfoTab}
        title={selectedPeer ? `@${selectedPeer}` : ""}
        subtitle={
          [activePeerInfo?.position, activePeerInfo?.department].filter(Boolean).join(" · ") ||
          "Личный чат"
        }
        avatarUrl={activePeerInfo?.avatar_url}
        onClose={() => setDmInfoOpen(false)}
        onJumpToMessage={(id) => {
          const nid = Number(id);
          setHighlightedMsgId(nid);
          const el = document.getElementById(`dm-msg-${nid}`);
          el?.scrollIntoView({ behavior: "smooth", block: "center" });
          setTimeout(() => setHighlightedMsgId(null), 2200);
        }}
        onPreviewImage={(url) => setLightboxUrl(url)}
        onOpenTask={onOpenTask}
        onOpenProfile={selectedPeer ? () => onOpenUserProfile(selectedPeer) : undefined}
      />

      {lightboxUrl && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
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
            >
              <IconClose size={18} />
            </button>
            <img src={lightboxUrl} alt="Вложение" className="lightbox-img" />
          </div>
        </div>
      )}
    </div>
  );
}
