import { useEffect } from "react";
import { useUserProfileQuery } from "../../entities/user/api/userQueries";
import { IconClose, IconLoader } from "../../shared/ui/Icons";

interface UserProfileViewerModalProps {
  username: string;
  onClose: () => void;
  onMessageUser?: (username: string) => void;
}

export function UserProfileViewerModal({
  username,
  onClose,
  onMessageUser,
}: UserProfileViewerModalProps) {
  const { data: profile, isLoading: loading, error } = useUserProfileQuery(username);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const errorText =
    error instanceof Error ? error.message : error ? "Не удалось загрузить профиль" : null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
        <div className="modal-header">
          <div className="modal-title-row">
            <span className="pill mono">@{username}</span>
            <span className="muted-meta">Профиль сотрудника</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть профиль">
            <IconClose size={16} />
          </button>
        </div>

        {loading ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "24px 0" }}>
            <IconLoader size={16} />
            <span className="muted-meta">Загрузка профиля...</span>
          </div>
        ) : errorText ? (
          <div className="error-banner" style={{ marginTop: 12 }}>
            {errorText}
          </div>
        ) : profile ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div className="profile-avatar-lg">
                {profile.avatar_url ? (
                  <img src={profile.avatar_url} alt={profile.username} className="avatar-img" />
                ) : (
                  <span>{profile.username.slice(0, 2).toUpperCase()}</span>
                )}
              </div>
              <div>
                <div style={{ fontSize: 17, fontWeight: 700 }}>@{profile.username}</div>
                <div className="muted-meta">{profile.email}</div>
                {(profile.position || profile.department) && (
                  <div style={{ marginTop: 4, display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {profile.position && <span className="badge info">{profile.position}</span>}
                    {profile.department && <span className="badge">{profile.department}</span>}
                  </div>
                )}
              </div>
            </div>

            {profile.bio ? (
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label>О себе</label>
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(255,255,255,0.03)",
                    border: "1px solid var(--border)",
                    fontSize: 13,
                    lineHeight: 1.5,
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {profile.bio}
                </div>
              </div>
            ) : (
              <p className="muted-note">Информация «О себе» не заполнена.</p>
            )}

            {onMessageUser && (
              <button
                type="button"
                className="primary-btn"
                style={{ width: "100%", marginTop: 4 }}
                onClick={() => {
                  onClose();
                  onMessageUser(profile.username);
                }}
              >
                Написать сообщение @{profile.username}
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
