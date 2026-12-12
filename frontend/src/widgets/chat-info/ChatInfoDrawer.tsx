import { useEffect, useMemo, useState } from "react";
import {
  useChatAttachmentsQuery,
  useChatInfoQuery,
  useChatLinksQuery,
  useChatSearchQuery,
} from "../../entities/chat/api/chatQueries";
import {
  useDmAttachmentsQuery,
  useDmInfoQuery,
  useDmLinksQuery,
  useDmSearchQuery,
} from "../../entities/dm/api/dmQueries";
import { downloadAttachment } from "../../shared/lib/media";
import {
  IconClose,
  IconDownload,
  IconImage,
  IconInfo,
  IconKanban,
  IconLoader,
  IconSearch,
  IconUser,
} from "../../shared/ui/Icons";

export type ChatInfoTab = "info" | "search" | "attachments" | "links";

interface ChatInfoDrawerProps {
  open: boolean;
  chatKind: "chat" | "dm";
  chatKey: string | null;
  initialTab?: ChatInfoTab;
  title: string;
  subtitle?: string;
  avatarUrl?: string | null;
  onClose: () => void;
  onJumpToMessage?: (msgId: string | number) => void;
  onPreviewImage?: (url: string) => void;
  onOpenTask?: (taskId: number) => void;
  onOpenProfile?: () => void;
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ru-RU", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return <>{text}</>;
  const start = Math.max(0, idx - 40);
  const end = Math.min(text.length, idx + q.length + 80);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return (
    <>
      {prefix}
      {text.slice(start, idx)}
      <mark className="chat-search-mark">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length, end)}
      {suffix}
    </>
  );
}

export function ChatInfoDrawer({
  open,
  chatKind,
  chatKey,
  initialTab = "info",
  title,
  subtitle,
  avatarUrl,
  onClose,
  onJumpToMessage,
  onPreviewImage,
  onOpenTask,
  onOpenProfile,
}: ChatInfoDrawerProps) {
  const [tab, setTab] = useState<ChatInfoTab>(initialTab);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarUrl]);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const chatInfoQuery = useChatInfoQuery(
    chatKind === "chat" ? chatKey : null,
    open && chatKind === "chat"
  );
  const dmInfoQuery = useDmInfoQuery(
    chatKind === "dm" ? chatKey : null,
    open && chatKind === "dm"
  );

  // Lazy-loaded only when the "Вложения" tab is active
  const chatAttachmentsQuery = useChatAttachmentsQuery(
    chatKind === "chat" ? chatKey : null,
    open && tab === "attachments" && chatKind === "chat"
  );
  const dmAttachmentsQuery = useDmAttachmentsQuery(
    chatKind === "dm" ? chatKey : null,
    open && tab === "attachments" && chatKind === "dm"
  );

  // Lazy-loaded only when the "Links" tab is active
  const chatLinksQuery = useChatLinksQuery(
    chatKind === "chat" ? chatKey : null,
    open && tab === "links" && chatKind === "chat"
  );
  const dmLinksQuery = useDmLinksQuery(
    chatKind === "dm" ? chatKey : null,
    open && tab === "links" && chatKind === "dm"
  );

  const chatSearchQuery = useChatSearchQuery(
    chatKind === "chat" ? chatKey : null,
    open && tab === "search" && chatKind === "chat" ? debouncedQuery : ""
  );
  const dmSearchQuery = useDmSearchQuery(
    chatKind === "dm" ? chatKey : null,
    open && tab === "search" && chatKind === "dm" ? debouncedQuery : ""
  );

  const infoData = chatKind === "chat" ? chatInfoQuery.data : dmInfoQuery.data;
  const infoLoading = chatKind === "chat" ? chatInfoQuery.isLoading : dmInfoQuery.isLoading;

  const activeAttachmentsQuery =
    chatKind === "chat" ? chatAttachmentsQuery : dmAttachmentsQuery;
  const attachmentsLoading = activeAttachmentsQuery.isLoading;

  const allAttachments = useMemo(() => {
    if (chatKind === "chat" && chatAttachmentsQuery.data) {
      return chatAttachmentsQuery.data.pages.flatMap((page) =>
        page.items.map((att) => ({
          url: att.url,
          contentType: att.contentType,
          sha256: att.sha256,
          author: att.role === "user" ? "Вы" : "AI Rag",
          createdAt: att.created_at,
          msgId: att.message_id,
        }))
      );
    }
    if (chatKind === "dm" && dmAttachmentsQuery.data) {
      return dmAttachmentsQuery.data.pages.flatMap((page) =>
        page.items.map((att) => ({
          url: att.url,
          contentType: att.contentType,
          sha256: att.sha256,
          author: `@${att.sender_username}`,
          createdAt: att.created_at,
          msgId: att.message_id,
        }))
      );
    }
    return [];
  }, [chatKind, chatAttachmentsQuery.data, dmAttachmentsQuery.data]);

  const linksTasks = useMemo(() => {
    if (chatKind === "chat" && chatLinksQuery.data) {
      return chatLinksQuery.data.tasks.map((t) => ({
        id: t.id,
        title: `Задача #${t.id}`,
        status: "",
        priority: "",
        createdAt: t.created_at,
      }));
    }
    if (chatKind === "dm" && dmLinksQuery.data) {
      return dmLinksQuery.data.tasks.map((t) => ({
        id: t.id,
        title: t.title || `Задача #${t.id}`,
        status: t.status,
        priority: t.priority,
        createdAt: t.created_at,
      }));
    }
    return [];
  }, [chatKind, chatLinksQuery.data, dmLinksQuery.data]);

  const linksUrls = useMemo(() => {
    if (chatKind === "chat" && chatLinksQuery.data) {
      return chatLinksQuery.data.urls.map((u) => ({
        url: u.url,
        author: "",
        createdAt: u.created_at,
      }));
    }
    if (chatKind === "dm" && dmLinksQuery.data) {
      return dmLinksQuery.data.urls.map((u) => ({
        url: u.url,
        author: `@${u.sender_username}`,
        createdAt: u.created_at,
      }));
    }
    return [];
  }, [chatKind, chatLinksQuery.data, dmLinksQuery.data]);

  const linksLoading = chatKind === "chat" ? chatLinksQuery.isLoading : dmLinksQuery.isLoading;
  const linksTotal = infoData?.total_links ?? linksTasks.length + linksUrls.length;

  const searchResults = useMemo(() => {
    if (chatKind === "chat" && chatSearchQuery.data) {
      return chatSearchQuery.data.items.map((m) => ({
        id: m.id,
        author: m.role === "user" ? "Вы" : "AI Rag",
        content: m.content,
        createdAt: m.created_at,
      }));
    }
    if (chatKind === "dm" && dmSearchQuery.data) {
      return dmSearchQuery.data.items.map((m) => ({
        id: m.id,
        author: `@${m.sender_username}`,
        content: m.content,
        createdAt: m.created_at,
      }));
    }
    return [];
  }, [chatKind, chatSearchQuery.data, dmSearchQuery.data]);

  const searchLoading =
    debouncedQuery.length > 0 &&
    (chatKind === "chat" ? chatSearchQuery.isLoading : dmSearchQuery.isLoading);

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="chat-info-modal" onClick={(e) => e.stopPropagation()}>
        <div className="chat-info-header">
          <div className="chat-info-title-wrap">
            <div className="dm-peer-avatar" style={{ width: 36, height: 36, fontSize: 13 }}>
              {avatarUrl && !avatarFailed ? (
                <img
                  src={avatarUrl}
                  alt={title}
                  className="avatar-img"
                  onError={() => setAvatarFailed(true)}
                />
              ) : (
                <span>{title.replace(/^@/, "").slice(0, 2).toUpperCase()}</span>
              )}
            </div>
            <div>
              <div className="chat-info-title">{title}</div>
              {subtitle && <div className="muted-meta">{subtitle}</div>}
            </div>
          </div>

          <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <IconClose size={16} />
          </button>
        </div>

        <div className="chat-info-tabs">
          <button
            type="button"
            className={`chat-info-tab ${tab === "info" ? "active" : ""}`}
            onClick={() => setTab("info")}
          >
            <IconInfo size={14} />
            <span>Информация</span>
          </button>
          <button
            type="button"
            className={`chat-info-tab ${tab === "search" ? "active" : ""}`}
            onClick={() => setTab("search")}
          >
            <IconSearch size={14} />
            <span>Поиск</span>
          </button>
          <button
            type="button"
            className={`chat-info-tab ${tab === "attachments" ? "active" : ""}`}
            onClick={() => setTab("attachments")}
          >
            <IconImage size={14} />
            <span>Вложения</span>
            <span className="pill mono">{infoData?.total_attachments ?? allAttachments.length}</span>
          </button>
          <button
            type="button"
            className={`chat-info-tab ${tab === "links" ? "active" : ""}`}
            onClick={() => setTab("links")}
          >
            <IconKanban size={14} />
            <span>Links</span>
            <span className="pill mono">{linksTotal}</span>
          </button>
        </div>

        <div className="chat-info-body">
          {tab === "info" && (
            <div className="chat-info-section">
              {infoLoading ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "24px 0" }}>
                  <IconLoader size={15} />
                  <span className="muted-meta">Загрузка статистики...</span>
                </div>
              ) : (
                <>
                  <div className="chat-info-stats">
                    <div className="chat-info-stat-card">
                      <span className="muted-meta">Сообщений</span>
                      <strong className="mono">{infoData?.total_messages ?? 0}</strong>
                    </div>
                    <div className="chat-info-stat-card">
                      <span className="muted-meta">Вложений</span>
                      <strong className="mono">{infoData?.total_attachments ?? 0}</strong>
                    </div>
                    <div className="chat-info-stat-card">
                      <span className="muted-meta">Links / Задач</span>
                      <strong className="mono">{infoData?.total_links ?? 0}</strong>
                    </div>
                  </div>

                  <div className="chat-info-meta-list">
                    <div className="chat-info-meta-row">
                      <span className="muted-meta">Начало переписки</span>
                      <span className="mono">{formatDateTime(infoData?.first_message_at)}</span>
                    </div>
                    <div className="chat-info-meta-row">
                      <span className="muted-meta">Последнее сообщение</span>
                      <span className="mono">{formatDateTime(infoData?.last_message_at)}</span>
                    </div>
                  </div>

                  {onOpenProfile && (
                    <button
                      type="button"
                      className="chat-info-profile-btn"
                      onClick={() => {
                        onClose();
                        onOpenProfile();
                      }}
                    >
                      <IconUser size={15} />
                      <span>Открыть профиль {title}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {tab === "search" && (
            <div className="chat-info-search-pane">
              <div className="chat-info-search-box">
                <IconSearch size={14} />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Поиск по всей переписке..."
                  autoFocus
                />
                {query && (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setQuery("")}
                    aria-label="Очистить поиск"
                  >
                    <IconClose size={12} />
                  </button>
                )}
              </div>

              {!debouncedQuery ? (
                <div className="muted-note" style={{ padding: "24px 0", textAlign: "center" }}>
                  Введите слово или фразу для поиска по сообщениям.
                </div>
              ) : searchLoading ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "24px 0" }}>
                  <IconLoader size={15} />
                  <span className="muted-meta">Поиск...</span>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="muted-note" style={{ padding: "24px 0", textAlign: "center" }}>
                  Ничего не найдено по запросу «{debouncedQuery}».
                </div>
              ) : (
                <div className="chat-info-results">
                  <div className="muted-meta" style={{ fontSize: 11.5, padding: "2px 2px 4px" }}>
                    Найдено сообщений: <strong className="mono">{searchResults.length}</strong>
                  </div>
                  {searchResults.map((m) => (
                    <button
                      key={`sr-${m.id}`}
                      type="button"
                      className="chat-info-result-item"
                      onClick={() => {
                        onJumpToMessage?.(m.id);
                        onClose();
                      }}
                    >
                      <div className="chat-info-result-head">
                        <strong>{m.author}</strong>
                        <span className="muted-meta mono">{formatDateTime(m.createdAt)}</span>
                      </div>
                      <div className="chat-info-result-text">
                        <HighlightMatch text={m.content} query={debouncedQuery} />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "attachments" && (
            <div>
              {attachmentsLoading ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "24px 0" }}>
                  <IconLoader size={15} />
                  <span className="muted-meta">Загрузка вложений...</span>
                </div>
              ) : allAttachments.length === 0 ? (
                <div className="muted-note" style={{ padding: "24px 0", textAlign: "center" }}>
                  В этом чате пока нет вложений.
                </div>
              ) : (
                <>
                  <div className="chat-info-att-grid">
                    {allAttachments.map((att, idx) => (
                      <div key={`cia-${att.msgId}-${idx}`} className="chat-info-att-card">
                        <div className="chat-info-att-media">
                          <img
                            src={att.url}
                            alt="Вложение"
                            loading="lazy"
                            className="chat-info-att-thumb"
                            onClick={() => onPreviewImage?.(att.url)}
                          />
                          <button
                            type="button"
                            className="chat-info-att-dl-float"
                            title="Скачать вложение"
                            aria-label="Скачать вложение"
                            onClick={(e) => {
                              e.stopPropagation();
                              downloadAttachment(att.url);
                            }}
                          >
                            <IconDownload size={14} />
                          </button>
                        </div>
                        <div className="chat-info-att-footer">
                          <div className="chat-info-att-meta">
                            <span className="chat-info-att-author">{att.author}</span>
                            <span className="muted-meta mono">
                              {formatDateTime(att.createdAt)}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  {activeAttachmentsQuery.hasNextPage && (
                    <button
                      type="button"
                      className="ghost-btn"
                      style={{ width: "100%", marginTop: 12 }}
                      disabled={activeAttachmentsQuery.isFetchingNextPage}
                      onClick={() => activeAttachmentsQuery.fetchNextPage()}
                    >
                      {activeAttachmentsQuery.isFetchingNextPage
                        ? "Загрузка..."
                        : "Загрузить ещё вложения"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {tab === "links" && (
            <div className="chat-info-section">
              {linksLoading ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "24px 0" }}>
                  <IconLoader size={15} />
                  <span className="muted-meta">Загрузка ссылок...</span>
                </div>
              ) : linksTasks.length === 0 && linksUrls.length === 0 ? (
                <div className="muted-note" style={{ padding: "24px 0", textAlign: "center" }}>
                  В этом чате пока нет упомянутых задач или ссылок.
                </div>
              ) : (
                <>
                  {linksTasks.length > 0 && (
                    <div>
                      <div className="section-label">Упомянутые задачи ({linksTasks.length})</div>
                      <div className="dm-task-cards" style={{ marginTop: 6 }}>
                        {linksTasks.map((tr) => (
                          <button
                            key={`link-task-${tr.id}`}
                            type="button"
                            className="dm-task-card chat-info-link-card"
                            onClick={() => {
                              onClose();
                              onOpenTask?.(tr.id);
                            }}
                          >
                            <span className={`dm-task-dot status-${tr.status || "todo"}`} />
                            <span className="mono dm-task-id">#{tr.id}</span>
                            <span className="dm-task-card-title">{tr.title}</span>
                            <span className="muted-meta mono">{formatDateTime(tr.createdAt)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {linksUrls.length > 0 && (
                    <div>
                      <div className="section-label">Внешние ссылки ({linksUrls.length})</div>
                      <div className="chat-info-results" style={{ marginTop: 6 }}>
                        {linksUrls.map((u, idx) => (
                          <a
                            key={`link-url-${idx}`}
                            href={u.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="chat-info-result-item"
                            style={{ textDecoration: "none" }}
                          >
                            <div className="chat-info-result-head">
                              <span className="md-link" style={{ wordBreak: "break-all" }}>
                                {u.url}
                              </span>
                            </div>
                            <div className="muted-meta mono">
                              {u.author ? `${u.author} · ` : ""}
                              {formatDateTime(u.createdAt)}
                            </div>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
