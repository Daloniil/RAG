import { useAuthStore } from "../../entities/user/model/authStore";
import { useUiStore } from "../../features/chat/model/uiStore";
import { useDmStore } from "../../features/dm/model/dmStore";
import {
  IconChat,
  IconKanban,
  IconLogout,
  IconPanelRight,
  IconSparkles,
} from "../../shared/ui/Icons";

interface TopbarProps {
  onSelectChatView: () => void;
  onLogout: () => void;
}

export function Topbar({ onSelectChatView, onLogout }: TopbarProps) {
  const user = useAuthStore((s) => s.user);
  const pageView = useUiStore((s) => s.pageView);
  const showInspector = useUiStore((s) => s.showInspector);
  const setPageView = useUiStore((s) => s.setPageView);
  const setShowProfileModal = useUiStore((s) => s.setShowProfileModal);
  const toggleInspector = useUiStore((s) => s.toggleInspector);
  const dmUnreadTotal = useDmStore((s) => s.unreadTotal);

  if (!user) return null;

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <span>AI Rag</span>
        </div>

        <nav className="topbar-nav" aria-label="Основная навигация">
          <button
            type="button"
            className={`nav-tab ${pageView === "dm" ? "active" : ""}`}
            onClick={() => {
              setPageView("dm");
              window.history.pushState(null, "", "/dm");
            }}
            aria-current={pageView === "dm" ? "page" : undefined}
          >
            <IconChat size={15} />
            <span>Коллеги</span>
            {dmUnreadTotal > 0 && <span className="dm-unread-badge">{dmUnreadTotal}</span>}
          </button>
          <button
            type="button"
            className={`nav-tab ${pageView === "chat" ? "active" : ""}`}
            onClick={onSelectChatView}
            aria-current={pageView === "chat" ? "page" : undefined}
          >
            <IconSparkles size={15} />
            <span>Чат с AI</span>
          </button>
          <button
            type="button"
            className={`nav-tab ${pageView === "board" ? "active" : ""}`}
            onClick={() => {
              setPageView("board");
              window.history.pushState(null, "", "/board");
            }}
            aria-current={pageView === "board" ? "page" : undefined}
          >
            <IconKanban size={15} />
            <span>Доска задач</span>
          </button>
        </nav>
      </div>

      <div className="user-area">
        {pageView === "chat" && (
          <button
            type="button"
            className={`ghost-btn ${showInspector ? "active" : ""}`}
            onClick={toggleInspector}
            aria-pressed={showInspector}
          >
            <IconPanelRight size={15} />
            <span>Инспектор</span>
          </button>
        )}

        <button
          type="button"
          className="user-chip"
          onClick={() => setShowProfileModal(true)}
          title="Редактировать профиль"
        >
          <span className="user-avatar">
            {user.avatar_url ? (
              <img src={user.avatar_url} alt={user.username} className="avatar-img" />
            ) : (
              user.username.slice(0, 1).toUpperCase()
            )}
          </span>
          <span>{user.username}</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onLogout}
          title="Выйти из аккаунта"
          aria-label="Выйти из аккаунта"
        >
          <IconLogout size={15} />
        </button>
      </div>
    </header>
  );
}
