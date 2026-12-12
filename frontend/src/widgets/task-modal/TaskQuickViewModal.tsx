import React, { useEffect, useMemo, useState } from "react";
import {
  useAddBoardCommentMutation,
  useBoardTaskQuery,
  useBoardUsersQuery,
  useDeleteBoardCommentMutation,
  useUpdateBoardTaskMutation,
} from "../../entities/task/api/taskQueries";
import { prepareAndUploadPhotos } from "../../shared/lib/media";
import { BoardTask, BoardTaskPriority, BoardTaskStatus, BoardUser, ChatAttachment } from "../../shared/types";
import { CustomSelect, SelectOption } from "../../shared/ui/CustomSelect";
import {
  IconCheck,
  IconClose,
  IconEdit,
  IconImage,
  IconKanban,
  IconLoader,
  IconSend,
  IconTrash,
  IconUpload,
} from "../../shared/ui/Icons";
import { MarkdownContent } from "../../shared/ui/MarkdownContent";

interface TaskQuickViewModalProps {
  taskId: number;
  currentUsername?: string;
  onClose: () => void;
  onOpenUserProfile?: (username: string) => void;
  onOpenOnBoard?: (taskId: number) => void;
}

const COLUMNS: { key: BoardTaskStatus; label: string; dotColor: string }[] = [
  { key: "todo", label: "К выполнению", dotColor: "var(--accent)" },
  { key: "in_progress", label: "В работе", dotColor: "var(--warn)" },
  { key: "review", label: "На ревью", dotColor: "var(--review)" },
  { key: "done", label: "Готово", dotColor: "var(--ok)" },
];

const STATUS_OPTIONS: SelectOption<BoardTaskStatus>[] = COLUMNS.map((c) => ({
  value: c.key,
  label: c.label,
  dotColor: c.dotColor,
}));

const PRIORITY_OPTIONS: SelectOption<BoardTaskPriority>[] = [
  { value: "high", label: "Высокий", dotColor: "var(--err)" },
  { value: "medium", label: "Средний", dotColor: "var(--warn)" },
  { value: "low", label: "Низкий", dotColor: "var(--ok)" },
];

function formatTaskDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("ru-RU", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function TaskQuickViewModal({
  taskId,
  currentUsername,
  onClose,
  onOpenUserProfile,
  onOpenOnBoard,
}: TaskQuickViewModalProps) {
  const { data: taskData, isLoading: loading, error } = useBoardTaskQuery(taskId);
  const { data: users = [] } = useBoardUsersQuery();
  const updateTaskMutation = useUpdateBoardTaskMutation();
  const addCommentMutation = useAddBoardCommentMutation();
  const deleteCommentMutation = useDeleteBoardCommentMutation();

  const [task, setTask] = useState<BoardTask | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [isEditingDesc, setIsEditingDesc] = useState(false);
  const [editAttachments, setEditAttachments] = useState<ChatAttachment[]>([]);
  const [uploadingEditPhotos, setUploadingEditPhotos] = useState(false);

  const [commentText, setCommentText] = useState("");
  const [commentAttachments, setCommentAttachments] = useState<ChatAttachment[]>([]);
  const [uploadingCommentPhotos, setUploadingCommentPhotos] = useState(false);

  const [photoError, setPhotoError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  useEffect(() => {
    if (taskData) {
      setTask(taskData);
      setEditTitle(taskData.title);
      setEditDesc(taskData.description || "");
      setEditAttachments(taskData.attachments || []);
    }
  }, [taskData]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (lightboxUrl) setLightboxUrl(null);
        else onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxUrl, onClose]);

  const usersByName = useMemo(() => {
    const map: Record<string, BoardUser> = {};
    for (const u of users) map[u.username] = u;
    return map;
  }, [users]);

  const taskAssigneeOptions: SelectOption<string>[] = useMemo(
    () => [
      { value: "", label: "Не назначен" },
      ...users.map((u) => ({
        value: u.username,
        label: `@${u.username}`,
        sublabel: u.position || undefined,
      })),
    ],
    [users]
  );

  const detailsDirty =
    task !== null &&
    (editTitle.trim() !== task.title ||
      editDesc.trim() !== (task.description || "") ||
      JSON.stringify(editAttachments) !== JSON.stringify(task.attachments || []));

  async function handleUpdateSelected(patch: {
    status?: string;
    priority?: string;
    assignee_username?: string | null;
  }) {
    if (!task) return;
    const updated = await updateTaskMutation.mutateAsync({ taskId: task.id, payload: patch });
    setTask((prev) => (prev ? { ...prev, ...updated } : updated));
  }

  async function handleSaveDetails() {
    if (!task || !editTitle.trim() || updateTaskMutation.isPending) return;
    const updated = await updateTaskMutation.mutateAsync({
      taskId: task.id,
      payload: {
        title: editTitle.trim(),
        description: editDesc.trim(),
        attachments: editAttachments,
      },
    });
    setTask((prev) => (prev ? { ...prev, ...updated } : updated));
    setEditTitle(updated.title);
    setEditDesc(updated.description || "");
    setEditAttachments(updated.attachments || []);
    setIsEditingDesc(false);
  }

  async function handleUploadPhotos(
    files: FileList | File[],
    current: ChatAttachment[],
    maxCount: number,
    setter: React.Dispatch<React.SetStateAction<ChatAttachment[]>>,
    setBusy: React.Dispatch<React.SetStateAction<boolean>>
  ) {
    setPhotoError(null);
    setBusy(true);
    try {
      const { attachments, warning } = await prepareAndUploadPhotos(
        files,
        current.length,
        maxCount
      );
      setter((prev) => [...prev, ...attachments].slice(0, maxCount));
      if (warning) setPhotoError(warning);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "Не удалось загрузить фото");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!task || (!commentText.trim() && commentAttachments.length === 0) || addCommentMutation.isPending) {
      return;
    }
    const created = await addCommentMutation.mutateAsync({
      taskId: task.id,
      content: commentText.trim(),
      attachments: commentAttachments,
    });
    setTask((prev) =>
      prev
        ? {
            ...prev,
            comments: [...(prev.comments || []), created],
            comments_count: (prev.comments_count ?? 0) + 1,
          }
        : prev
    );
    setCommentText("");
    setCommentAttachments([]);
    setPhotoError(null);
  }

  async function handleDeleteComment(commentId: number) {
    if (!task) return;
    await deleteCommentMutation.mutateAsync({ taskId: task.id, commentId });
    setTask((prev) =>
      prev
        ? {
            ...prev,
            comments: (prev.comments || []).filter((c) => c.id !== commentId),
            comments_count: Math.max(0, (prev.comments_count ?? 1) - 1),
          }
        : prev
    );
  }

  const creatorUser = task ? usersByName[task.creator_username] : undefined;
  const statusMeta = task ? COLUMNS.find((c) => c.key === task.status) : undefined;
  const errorText = error instanceof Error ? error.message : error ? "Не удалось загрузить задачу" : null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="task-modal-shell" onClick={(e) => e.stopPropagation()}>
        <div className="task-modal-topbar">
          <div className="task-modal-breadcrumb">
            <span className="task-modal-id mono">TASK-{taskId}</span>
            {statusMeta && (
              <span className="task-status-chip">
                <span
                  className="cselect-dot"
                  style={{ background: statusMeta.dotColor }}
                  aria-hidden="true"
                />
                <span>{statusMeta.label}</span>
              </span>
            )}
          </div>

          <div className="modal-header-actions">
            {detailsDirty && task && (
              <div className="task-dirty-actions">
                <button
                  type="button"
                  className="ghost-btn compact"
                  onClick={() => {
                    setEditTitle(task.title);
                    setEditDesc(task.description || "");
                    setEditAttachments(task.attachments || []);
                    setIsEditingDesc(false);
                  }}
                >
                  Отменить
                </button>
                <button
                  type="button"
                  className="primary-btn auto-width compact"
                  onClick={handleSaveDetails}
                  disabled={updateTaskMutation.isPending || !editTitle.trim()}
                >
                  {updateTaskMutation.isPending ? <IconLoader size={13} /> : <IconCheck size={13} />}
                  <span>{updateTaskMutation.isPending ? "Сохранение..." : "Сохранить"}</span>
                </button>
              </div>
            )}

            {onOpenOnBoard && task && (
              <button
                type="button"
                className="ghost-btn compact"
                onClick={() => onOpenOnBoard(task.id)}
              >
                <IconKanban size={13} />
                <span>На доске</span>
              </button>
            )}

            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Закрыть задачу"
            >
              <IconClose size={16} />
            </button>
          </div>
        </div>

        {loading ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "40px 24px" }}>
            <IconLoader size={16} />
            <span className="muted-meta">Загрузка задачи...</span>
          </div>
        ) : errorText ? (
          <div className="error-banner" style={{ margin: 20 }}>
            {errorText}
          </div>
        ) : task ? (
          <div className="task-modal-body">
            <div className="task-modal-main">
              <input
                id="quick-detail-title"
                className="task-hero-title-input"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder="Название задачи..."
                aria-label="Название задачи"
              />

              <div className="task-section">
                <div className="task-section-head">
                  <span className="section-label" style={{ marginBottom: 0 }}>
                    Описание
                  </span>
                  <button
                    type="button"
                    className="ghost-btn compact"
                    onClick={() => setIsEditingDesc((v) => !v)}
                  >
                    <IconEdit size={12} />
                    <span>{isEditingDesc ? "Предпросмотр" : "Редактировать"}</span>
                  </button>
                </div>

                {isEditingDesc ? (
                  <textarea
                    className="field-textarea task-desc-editor"
                    rows={7}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    placeholder="Опишите задачу (поддерживается Markdown)..."
                    autoFocus
                  />
                ) : editDesc.trim() ? (
                  <div
                    className="task-desc-rendered"
                    onDoubleClick={() => setIsEditingDesc(true)}
                    title="Двойной клик для редактирования"
                  >
                    <MarkdownContent content={editDesc} onOpenUserProfile={onOpenUserProfile} />
                  </div>
                ) : (
                  <button
                    type="button"
                    className="task-desc-empty"
                    onClick={() => setIsEditingDesc(true)}
                  >
                    Нажмите, чтобы добавить описание задачи...
                  </button>
                )}
              </div>

              <div className="task-section">
                <div className="task-section-head">
                  <span className="section-label" style={{ marginBottom: 0 }}>
                    Вложения ({editAttachments.length}/5)
                  </span>
                  <label className="ghost-btn compact upload-label">
                    {uploadingEditPhotos ? <IconLoader size={12} /> : <IconUpload size={12} />}
                    <span>Добавить фото</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      multiple
                      hidden
                      disabled={uploadingEditPhotos || editAttachments.length >= 5}
                      onChange={(e) => {
                        if (e.target.files?.length) {
                          handleUploadPhotos(
                            e.target.files,
                            editAttachments,
                            5,
                            setEditAttachments,
                            setUploadingEditPhotos
                          );
                        }
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>

                {editAttachments.length > 0 && (
                  <div className="task-gallery-grid">
                    {editAttachments.map((att, idx) => (
                      <div key={`edit-${att.sha256}-${idx}`} className="task-gallery-item">
                        <img
                          src={att.url}
                          alt="Вложение к задаче"
                          onClick={() => setLightboxUrl(att.url)}
                        />
                        <button
                          type="button"
                          className="task-gallery-remove"
                          onClick={() =>
                            setEditAttachments((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Удалить фото"
                        >
                          <IconClose size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="task-section">
                <div className="task-section-head">
                  <span className="section-label" style={{ marginBottom: 0 }}>
                    Комментарии ({(task.comments || []).length})
                  </span>
                </div>

                <div className="comments-list">
                  {(task.comments || []).length === 0 ? (
                    <div className="muted-note">Пока нет комментариев.</div>
                  ) : (
                    (task.comments || []).map((c) => {
                      const authorUser = usersByName[c.author_username];
                      const isOwn = currentUsername === c.author_username;
                      return (
                        <div key={c.id} className="comment-card">
                          <div className="comment-head">
                            <div className="comment-author-wrap">
                              <button
                                type="button"
                                className="mention-tag-btn comment-author-btn"
                                onClick={() => onOpenUserProfile?.(c.author_username)}
                              >
                                <span className="mini-avatar">
                                  {authorUser?.avatar_url ? (
                                    <img src={authorUser.avatar_url} alt="" />
                                  ) : (
                                    c.author_username[0]
                                  )}
                                </span>
                                <span className="comment-author">@{c.author_username}</span>
                              </button>
                              {authorUser?.position && (
                                <span className="comment-author-role">{authorUser.position}</span>
                              )}
                            </div>

                            <div className="comment-head-right">
                              <span className="comment-time mono">
                                {formatTaskDate(c.created_at)}
                              </span>
                              {isOwn && (
                                <button
                                  type="button"
                                  className="icon-btn compact danger-hover"
                                  onClick={() => handleDeleteComment(c.id)}
                                  title="Удалить комментарий"
                                >
                                  <IconTrash size={12} />
                                </button>
                              )}
                            </div>
                          </div>

                          {c.content && (
                            <div className="comment-body">
                              <MarkdownContent
                                content={c.content}
                                onOpenUserProfile={onOpenUserProfile}
                              />
                            </div>
                          )}

                          {c.attachments && c.attachments.length > 0 && (
                            <div className="comment-att-row">
                              {c.attachments.map((att, idx) => (
                                <img
                                  key={`c-${c.id}-${idx}`}
                                  src={att.url}
                                  alt="Фото в комментарии"
                                  className="comment-att-img"
                                  onClick={() => setLightboxUrl(att.url)}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                {photoError && <div className="error-banner">{photoError}</div>}

                <div className="comment-composer-box">
                  {commentAttachments.length > 0 && (
                    <div className="task-att-strip" style={{ padding: "8px 10px 0" }}>
                      {commentAttachments.map((att, idx) => (
                        <div key={`catt-${idx}`} className="task-att-thumb">
                          <img src={att.url} alt="Фото комментария" />
                          <button
                            type="button"
                            className="att-remove-btn"
                            onClick={() =>
                              setCommentAttachments((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Убрать фото"
                          >
                            <IconClose size={10} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <form className="comment-form" onSubmit={handleAddComment}>
                    <label className="icon-btn upload-label" title="Прикрепить фото (до 2)">
                      {uploadingCommentPhotos ? (
                        <IconLoader size={14} />
                      ) : (
                        <IconImage size={14} />
                      )}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        multiple
                        hidden
                        disabled={uploadingCommentPhotos || commentAttachments.length >= 2}
                        onChange={(e) => {
                          if (e.target.files?.length) {
                            handleUploadPhotos(
                              e.target.files,
                              commentAttachments,
                              2,
                              setCommentAttachments,
                              setUploadingCommentPhotos
                            );
                          }
                          e.target.value = "";
                        }}
                      />
                    </label>
                    <input
                      className="field-input"
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      placeholder="Написать комментарий (можно @упомянуть)..."
                      disabled={addCommentMutation.isPending}
                    />
                    <button
                      type="submit"
                      className="primary-btn auto-width compact"
                      disabled={
                        addCommentMutation.isPending ||
                        (!commentText.trim() && commentAttachments.length === 0)
                      }
                    >
                      <IconSend size={13} />
                      <span>Отправить</span>
                    </button>
                  </form>
                </div>
              </div>
            </div>

            <aside className="task-modal-sidebar" aria-label="Свойства задачи">
              <div className="section-label">Свойства</div>

              <div className="task-prop-group">
                <label>Статус</label>
                <CustomSelect
                  value={task.status}
                  options={STATUS_OPTIONS}
                  onChange={(status) => handleUpdateSelected({ status })}
                  ariaLabel="Статус задачи"
                  align="right"
                />
              </div>

              <div className="task-prop-group">
                <label>Приоритет</label>
                <CustomSelect
                  value={task.priority}
                  options={PRIORITY_OPTIONS}
                  onChange={(priority) => handleUpdateSelected({ priority })}
                  ariaLabel="Приоритет задачи"
                  align="right"
                />
              </div>

              <div className="task-prop-group">
                <label>Исполнитель</label>
                <CustomSelect
                  value={task.assignee_username || ""}
                  options={taskAssigneeOptions}
                  onChange={(val) => handleUpdateSelected({ assignee_username: val || null })}
                  ariaLabel="Исполнитель задачи"
                  align="right"
                />
              </div>

              <div className="task-sidebar-divider" />

              <div className="section-label">Информация</div>
              <div className="task-info-list">
                <div className="task-info-row">
                  <span className="task-info-label">Автор</span>
                  <button
                    type="button"
                    className="assignee-chip mention-tag-btn"
                    onClick={() => onOpenUserProfile?.(task.creator_username)}
                  >
                    <span className="mini-avatar">
                      {creatorUser?.avatar_url ? (
                        <img src={creatorUser.avatar_url} alt="" />
                      ) : (
                        task.creator_username[0]
                      )}
                    </span>
                    <span>@{task.creator_username}</span>
                  </button>
                </div>

                <div className="task-info-row">
                  <span className="task-info-label">Создано</span>
                  <span className="task-info-val mono">{formatTaskDate(task.created_at)}</span>
                </div>

                <div className="task-info-row">
                  <span className="task-info-label">Обновлено</span>
                  <span className="task-info-val mono">{formatTaskDate(task.updated_at)}</span>
                </div>

                <div className="task-info-row">
                  <span className="task-info-label">Вложения</span>
                  <span className="task-info-val mono">{editAttachments.length} / 5</span>
                </div>
              </div>
            </aside>
          </div>
        ) : null}
      </div>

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
              className="lightbox-close"
              onClick={() => setLightboxUrl(null)}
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
