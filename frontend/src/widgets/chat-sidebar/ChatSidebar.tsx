import React, { useMemo, useState } from "react";
import { ChatSession } from "../../shared/types";
import { IconCheck, IconClose, IconPlus, IconSearch, IconTrash } from "../../shared/ui/Icons";

interface ChatSidebarProps {
  chats: ChatSession[];
  activeChatId: string | null;
  loading: boolean;
  onNewChat: () => void;
  onSelectChat: (chatId: string) => void;
  onDeleteChat: (chatId: string) => void;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString([], { day: "2-digit", month: "short" });
}

export function ChatSidebar({
  chats,
  activeChatId,
  loading,
  onNewChat,
  onSelectChat,
  onDeleteChat,
}: ChatSidebarProps) {
  const [query, setQuery] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filteredChats = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter((c) => c.title.toLowerCase().includes(q));
  }, [chats, query]);

  return (
    <aside className="chats-sidebar" aria-label="Список чатов">
      <div className="chats-sidebar-header">
        <button type="button" className="new-chat-btn" onClick={onNewChat}>
          <IconPlus size={15} />
          <span>Новый чат</span>
        </button>

        <div className="sidebar-search">
          <IconSearch size={14} className="sidebar-search-icon" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по чатам..."
            aria-label="Поиск по чатам"
          />
          {query && (
            <button
              type="button"
              className="sidebar-search-clear"
              onClick={() => setQuery("")}
              aria-label="Очистить поиск"
            >
              <IconClose size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="chats-list" role="list">
        {loading ? (
          <div className="skeleton-chat-list" aria-busy="true" aria-label="Загрузка чатов">
            <div className="skeleton-chat-item" />
            <div className="skeleton-chat-item" />
            <div className="skeleton-chat-item" />
            <div className="skeleton-chat-item" />
            <div className="skeleton-chat-item" />
          </div>
        ) : filteredChats.length === 0 ? (
          <div className="sidebar-empty">
            {query ? "Чаты не найдены" : "Нет чатов"}
          </div>
        ) : (
          filteredChats.map((c) => {
            const isActive = c.id === activeChatId;
            const isConfirming = confirmDeleteId === c.id;
            return (
              <div
                key={c.id}
                role="listitem"
                className={`chat-item-row ${isActive ? "active" : ""}`}
              >
                <button
                  type="button"
                  className="chat-item-btn"
                  onClick={() => {
                    setConfirmDeleteId(null);
                    onSelectChat(c.id);
                  }}
                  aria-current={isActive ? "page" : undefined}
                >
                  <span className="chat-item-title">{c.title}</span>
                  <span className="chat-item-date">
                    {formatShortDate(c.updated_at || c.created_at)}
                  </span>
                </button>

                {isConfirming ? (
                  <div className="chat-del-confirm">
                    <button
                      type="button"
                      className="icon-btn-xs danger"
                      onClick={() => {
                        setConfirmDeleteId(null);
                        onDeleteChat(c.id);
                      }}
                      title="Подтвердить удаление"
                      aria-label="Подтвердить удаление чата"
                    >
                      <IconCheck size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn-xs"
                      onClick={() => setConfirmDeleteId(null)}
                      title="Отмена"
                      aria-label="Отменить удаление"
                    >
                      <IconClose size={13} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="chat-del-btn"
                    title="Удалить чат"
                    aria-label={`Удалить чат ${c.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeleteId(c.id);
                    }}
                  >
                    <IconTrash size={13} />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
