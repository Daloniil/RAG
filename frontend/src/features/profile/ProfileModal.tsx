import React, { useEffect, useState } from "react";
import { api } from "../../shared/api/client";
import { IconClose, IconLoader, IconTrash, IconUpload } from "../../shared/ui/Icons";
import { User } from "../../shared/types";

interface ProfileModalProps {
  user: User;
  onClose: () => void;
  onUpdated: (user: User) => void;
}

function resizeImageToDataUrl(file: File, size = 160): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Некорректное изображение"));
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("Canvas unavailable"));

        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function ProfileModal({ user, onClose, onUpdated }: ProfileModalProps) {
  const [username, setUsername] = useState(user.username);
  const [avatarUrl, setAvatarUrl] = useState(user.avatar_url || "");
  const [position, setPosition] = useState(user.position || "");
  const [department, setDepartment] = useState(user.department || "");
  const [bio, setBio] = useState(user.bio || "");
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const dataUrl = await resizeImageToDataUrl(file, 160);
      const updated = await api.uploadAvatar(dataUrl);
      setAvatarUrl(updated.avatar_url || "");
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки аватарки в S3");
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const updated = await api.updateProfile({
        username: username.trim(),
        avatar_url: avatarUrl.trim(),
        position: position.trim(),
        department: department.trim(),
        bio: bio.trim(),
      });
      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить профиль");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 id="profile-modal-title">Профиль</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Закрыть профиль"
          >
            <IconClose size={16} />
          </button>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="profile-avatar-row">
            <div className="profile-avatar-lg">
              {avatarUrl ? (
                <img src={avatarUrl} alt={username} />
              ) : (
                <span>{username[0] || "U"}</span>
              )}
            </div>
            <div className="profile-avatar-actions">
              <label className="ghost-btn upload-label">
                {uploading ? <IconLoader size={14} /> : <IconUpload size={14} />}
                <span>{uploading ? "Загрузка..." : "Загрузить фото"}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={handleFileChange}
                  disabled={uploading || saving}
                />
              </label>
              {avatarUrl && (
                <button
                  type="button"
                  className="ghost-btn danger-hover"
                  onClick={() => setAvatarUrl("")}
                >
                  <IconTrash size={14} />
                  <span>Убрать фото</span>
                </button>
              )}
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="profile-username">Имя пользователя</label>
            <input
              id="profile-username"
              className="field-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>

          <div className="form-grid-2">
            <div className="form-group">
              <label htmlFor="profile-position">Должность</label>
              <input
                id="profile-position"
                className="field-input"
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                placeholder="Frontend Developer"
              />
            </div>
            <div className="form-group">
              <label htmlFor="profile-department">Отдел</label>
              <input
                id="profile-department"
                className="field-input"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Engineering"
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="profile-bio">О себе</label>
            <textarea
              id="profile-bio"
              className="field-textarea"
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Чем занимаетесь в команде..."
            />
          </div>

          <div className="modal-actions">
            <button type="button" className="ghost-btn" onClick={onClose}>
              Отмена
            </button>
            <button type="submit" className="primary-btn auto-width" disabled={saving || uploading}>
              {saving ? (
                <>
                  <IconLoader size={14} />
                  <span>Сохранение...</span>
                </>
              ) : (
                "Сохранить"
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
