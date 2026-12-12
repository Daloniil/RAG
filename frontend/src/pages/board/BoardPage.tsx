import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import { api } from "../../shared/api/client";
import { CustomSelect, SelectOption } from "../../shared/ui/CustomSelect";
import {
  IconCheck,
  IconClose,
  IconComment,
  IconEdit,
  IconImage,
  IconLoader,
  IconPlus,
  IconSearch,
  IconSend,
  IconSort,
  IconTrash,
  IconUpload,
  IconUser,
} from "../../shared/ui/Icons";
import { MarkdownContent } from "../../shared/ui/MarkdownContent";
import {
  BoardTask,
  BoardTaskComment,
  BoardTaskPriority,
  BoardTaskStatus,
  BoardUser,
  ChatAttachment,
} from "../../shared/types";
import { UserProfileViewerModal } from "../../features/profile/UserProfileViewerModal";
import { uploadImagesWithS3Cache } from "../../shared/lib/mediaUpload";

type SortMode =
  | "newest"
  | "oldest"
  | "priority_desc"
  | "priority_asc"
  | "updated"
  | "comments";

const COLUMNS: {
  key: BoardTaskStatus;
  label: string;
  colorClass: string;
  dotColor: string;
}[] = [
  { key: "todo", label: "К выполнению", colorClass: "col-todo", dotColor: "var(--accent)" },
  { key: "in_progress", label: "В работе", colorClass: "col-progress", dotColor: "var(--warn)" },
  { key: "review", label: "На ревью", colorClass: "col-review", dotColor: "var(--review)" },
  { key: "done", label: "Готово", colorClass: "col-done", dotColor: "var(--ok)" },
];

const PRIORITY_META: Record<
  BoardTaskPriority,
  { label: string; badgeClass: string; dotColor: string; weight: number }
> = {
  high: { label: "Высокий", badgeClass: "err", dotColor: "var(--err)", weight: 3 },
  medium: { label: "Средний", badgeClass: "warn", dotColor: "var(--warn)", weight: 2 },
  low: { label: "Низкий", badgeClass: "ok", dotColor: "var(--ok)", weight: 1 },
};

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

const SORT_OPTIONS: SelectOption<SortMode>[] = [
  { value: "newest", label: "Сначала новые" },
  { value: "oldest", label: "Сначала старые" },
  { value: "priority_desc", label: "Приоритет: высокий → низкий" },
  { value: "priority_asc", label: "Приоритет: низкий → высокий" },
  { value: "updated", label: "Недавно обновлённые" },
  { value: "comments", label: "По комментариям" },
];

interface KanbanBoardProps {
  currentUsername?: string;
  initialTaskId?: number | null;
  onInitialTaskHandled?: () => void;
}

export function BoardPage({
  currentUsername,
  initialTaskId,
  onInitialTaskHandled,
}: KanbanBoardProps) {
  const [tasks, setTasks] = useState<BoardTask[]>([]);
  const [users, setUsers] = useState<BoardUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);

  // Filters & Sort (synced with URL query params & processed on backend)
  const [searchQuery, setSearchQuery] = useState<string>(
    () => new URLSearchParams(window.location.search).get("search") || ""
  );
  const [debouncedSearch, setDebouncedSearch] = useState<string>(
    () => new URLSearchParams(window.location.search).get("search") || ""
  );
  const [filterPriority, setFilterPriority] = useState<string>(
    () => new URLSearchParams(window.location.search).get("priority") || "all"
  );
  const [filterAssignee, setFilterAssignee] = useState<string>(
    () => new URLSearchParams(window.location.search).get("assignee") || "all"
  );
  const [sortMode, setSortMode] = useState<SortMode>(
    () => (new URLSearchParams(window.location.search).get("sort") as SortMode) || "newest"
  );

  // Create modal
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newStatus, setNewStatus] = useState<BoardTaskStatus>("todo");
  const [newPriority, setNewPriority] = useState<BoardTaskPriority>("medium");
  const [newAssignee, setNewAssignee] = useState<string>("");
  const [newAttachments, setNewAttachments] = useState<ChatAttachment[]>([]);
  const [uploadingNewPhotos, setUploadingNewPhotos] = useState(false);
  const [creating, setCreating] = useState(false);

  // Detail modal
  const [selectedTask, setSelectedTask] = useState<BoardTask | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [isEditingDesc, setIsEditingDesc] = useState(false);
  const [editAttachments, setEditAttachments] = useState<ChatAttachment[]>([]);
  const [uploadingEditPhotos, setUploadingEditPhotos] = useState(false);
  const [savingDetails, setSavingDetails] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [commentAttachments, setCommentAttachments] = useState<ChatAttachment[]>([]);
  const [uploadingCommentPhotos, setUploadingCommentPhotos] = useState(false);
  const [addingComment, setAddingComment] = useState(false);
  const [viewingUsername, setViewingUsername] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  // Drag & Drop
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverCol, setDragOverCol] = useState<BoardTaskStatus | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const fetchFilteredTasks = useCallback(async () => {
    const t = await api.getBoardTasks({
      search: debouncedSearch,
      priority: filterPriority,
      assignee_username: filterAssignee,
      sort: sortMode,
    });
    setTasks(t);
  }, [debouncedSearch, filterPriority, filterAssignee, sortMode]);

  const fetchFilteredTasksRef = useRef(fetchFilteredTasks);
  useEffect(() => {
    fetchFilteredTasksRef.current = fetchFilteredTasks;
  }, [fetchFilteredTasks]);

  useEffect(() => {
    const rawFromUrl = new URLSearchParams(window.location.search).get("task");
    const urlTaskId = rawFromUrl ? Number(rawFromUrl) : null;
    const targetId = initialTaskId ?? (urlTaskId && Number.isInteger(urlTaskId) ? urlTaskId : null);
    if (!targetId) return;

    let active = true;
    api
      .getBoardTask(targetId)
      .then((task) => {
        if (active) {
          openTaskModal(task);
        }
      })
      .catch(console.error)
      .finally(() => {
        if (active) onInitialTaskHandled?.();
      });

    return () => {
      active = false;
    };
  }, [initialTaskId]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
    if (filterPriority !== "all") params.set("priority", filterPriority);
    if (filterAssignee !== "all") params.set("assignee", filterAssignee);
    if (sortMode !== "newest") params.set("sort", sortMode);
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
    window.history.replaceState(null, "", nextUrl);

    fetchFilteredTasks()
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [debouncedSearch, filterPriority, filterAssignee, sortMode, fetchFilteredTasks]);

  useEffect(() => {
    api.getBoardUsers().then(setUsers).catch(console.error);

    const socket = io({ path: "/socket.io", transports: ["websocket", "polling"] });
    socket.on("connect", () => setWsConnected(true));
    socket.on("disconnect", () => setWsConnected(false));

    socket.on("task:created", () => {
      fetchFilteredTasksRef.current().catch(console.error);
    });

    socket.on("task:updated", (task: BoardTask) => {
      fetchFilteredTasksRef.current().catch(console.error);
      setSelectedTask((prev) => (prev && prev.id === task.id ? { ...prev, ...task } : prev));
    });

    socket.on("task:deleted", ({ id }: { id: number }) => {
      setTasks((prev) => prev.filter((x) => x.id !== id));
      setSelectedTask((prev) => (prev && prev.id === id ? null : prev));
    });

    socket.on(
      "task:comment_added",
      ({ task_id, comment }: { task_id: number; comment: BoardTaskComment }) => {
        setTasks((prev) =>
          prev.map((x) =>
            x.id === task_id ? { ...x, comments_count: (x.comments_count ?? 0) + 1 } : x
          )
        );
        setSelectedTask((prev) => {
          if (!prev || prev.id !== task_id) return prev;
          const existing = prev.comments || [];
          if (existing.some((c) => c.id === comment.id)) return prev;
          return { ...prev, comments: [...existing, comment] };
        });
      }
    );

    socket.on(
      "task:comment_deleted",
      ({ task_id, comment_id }: { task_id: number; comment_id: number }) => {
        setTasks((prev) =>
          prev.map((x) =>
            x.id === task_id
              ? { ...x, comments_count: Math.max(0, (x.comments_count ?? 1) - 1) }
              : x
          )
        );
        setSelectedTask((prev) => {
          if (!prev || prev.id !== task_id) return prev;
          return {
            ...prev,
            comments: (prev.comments || []).filter((c) => c.id !== comment_id),
          };
        });
      }
    );

    return () => {
      socket.disconnect();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (lightboxUrl) {
          setLightboxUrl(null);
          return;
        }
        if (viewingUsername) {
          setViewingUsername(null);
          return;
        }
        if (showCreate) setShowCreate(false);
        if (selectedTask) {
          setSelectedTask(null);
          setConfirmDelete(false);
          setIsEditingDesc(false);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showCreate, selectedTask, lightboxUrl, viewingUsername]);

  const usersByName = useMemo(() => {
    const map: Record<string, BoardUser> = {};
    for (const u of users) map[u.username] = u;
    return map;
  }, [users]);

  const assigneeFilterOptions: SelectOption<string>[] = useMemo(
    () => [
      { value: "all", label: "Все исполнители" },
      { value: "unassigned", label: "Без владельца" },
      ...users.map((u) => ({
        value: u.username,
        label: `@${u.username}`,
        description: u.position || undefined,
        avatarUrl: u.avatar_url,
        avatarText: u.username[0],
      })),
    ],
    [users]
  );

  const taskAssigneeOptions: SelectOption<string>[] = useMemo(
    () => [
      { value: "", label: "Не назначен" },
      ...users.map((u) => ({
        value: u.username,
        label: `@${u.username}`,
        description: u.position || undefined,
        avatarUrl: u.avatar_url,
        avatarText: u.username[0],
      })),
    ],
    [users]
  );

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    filterPriority !== "all" ||
    filterAssignee !== "all" ||
    sortMode !== "newest";

  function openCreateInColumn(status: BoardTaskStatus = "todo") {
    setNewStatus(status);
    setShowCreate(true);
  }

  async function openTaskModal(task: BoardTask) {
    setSelectedTask(task);
    setEditTitle(task.title);
    setEditDesc(task.description || "");
    setIsEditingDesc(false);
    setEditAttachments(task.attachments || []);
    setCommentAttachments([]);
    setPhotoError(null);
    setConfirmDelete(false);
    try {
      const full = await api.getBoardTask(task.id);
      setSelectedTask(full);
      setEditTitle(full.title);
      setEditDesc(full.description || "");
      setEditAttachments(full.attachments || []);
    } catch (err) {
      console.error(err);
    }
  }

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim() || creating) return;
    setCreating(true);
    try {
      await api.createBoardTask({
        title: newTitle.trim(),
        description: newDesc.trim(),
        status: newStatus,
        priority: newPriority,
        assignee_username: newAssignee || null,
        attachments: newAttachments,
      });
      setNewTitle("");
      setNewDesc("");
      setNewStatus("todo");
      setNewPriority("medium");
      setNewAssignee("");
      setNewAttachments([]);
      setShowCreate(false);
    } finally {
      setCreating(false);
    }
  }

  async function handleUploadPhotos(
    files: FileList | null,
    existing: ChatAttachment[],
    maxCount: number,
    setList: React.Dispatch<React.SetStateAction<ChatAttachment[]>>,
    setBusy: React.Dispatch<React.SetStateAction<boolean>>
  ) {
    if (!files || files.length === 0) return;
    setPhotoError(null);
    if (existing.length >= maxCount) {
      setPhotoError(`Максимум ${maxCount} фото`);
      return;
    }
    setBusy(true);
    try {
      const uploaded = await uploadImagesWithS3Cache(Array.from(files), existing.length, maxCount);
      if (uploaded.length > 0) {
        setList((prev) => [...prev, ...uploaded].slice(0, maxCount));
      }
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : "Ошибка загрузки фото");
    } finally {
      setBusy(false);
    }
  }

  function renderTextWithMentions(text: string) {
    const parts = text.split(/(@[a-zA-Z0-9_-]+)/g);
    return parts.map((part, idx) => {
      if (part.startsWith("@") && part.length > 1) {
        const uname = part.slice(1);
        return (
          <button
            key={`${uname}-${idx}`}
            type="button"
            className="mention-tag-btn"
            onClick={(e) => {
              e.stopPropagation();
              setViewingUsername(uname);
            }}
          >
            {part}
          </button>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  }

  async function handleMoveStatus(taskId: number, status: BoardTaskStatus) {
    const prevTask = tasks.find((t) => t.id === taskId);
    if (!prevTask || prevTask.status === status) return;
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status } : t)));
    try {
      await api.updateBoardTask(taskId, { status });
    } catch (err) {
      console.error(err);
      setTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, status: prevTask.status } : t))
      );
    }
  }

  async function handleUpdateSelected(patch: {
    title?: string;
    description?: string;
    status?: BoardTaskStatus;
    priority?: BoardTaskPriority;
    assignee_username?: string | null;
    attachments?: ChatAttachment[];
  }) {
    if (!selectedTask) return;
    const updated = await api.updateBoardTask(selectedTask.id, patch);
    setSelectedTask((prev) => (prev ? { ...prev, ...updated } : null));
  }

  async function handleSaveDetails() {
    if (!selectedTask || !editTitle.trim() || savingDetails) return;
    setSavingDetails(true);
    try {
      await handleUpdateSelected({
        title: editTitle.trim(),
        description: editDesc.trim(),
        attachments: editAttachments,
      });
      setIsEditingDesc(false);
    } finally {
      setSavingDetails(false);
    }
  }

  function formatTaskDate(iso: string): string {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleString("ru-RU", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  async function handleDeleteSelected() {
    if (!selectedTask) return;
    await api.deleteBoardTask(selectedTask.id);
    setSelectedTask(null);
    setConfirmDelete(false);
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTask || (!commentText.trim() && commentAttachments.length === 0) || addingComment) {
      return;
    }
    setAddingComment(true);
    try {
      await api.addBoardComment(selectedTask.id, commentText.trim(), commentAttachments);
      setCommentText("");
      setCommentAttachments([]);
    } finally {
      setAddingComment(false);
    }
  }

  async function handleDeleteComment(commentId: number) {
    if (!selectedTask) return;
    try {
      await api.deleteBoardComment(selectedTask.id, commentId);
      setSelectedTask((prev) =>
        prev
          ? {
              ...prev,
              comments: (prev.comments || []).filter((c) => c.id !== commentId),
            }
          : null
      );
    } catch (err) {
      console.error(err);
    }
  }

  const detailsDirty =
    selectedTask !== null &&
    (editTitle.trim() !== selectedTask.title ||
      editDesc.trim() !== (selectedTask.description || "") ||
      JSON.stringify(editAttachments) !== JSON.stringify(selectedTask.attachments || []));

  return (
    <div className="kanban-shell">
      <div className="kanban-header-stack">
        <div className="kanban-toolbar">
          <div className="kanban-toolbar-left">
            <h1 className="kanban-title">Доска задач</h1>
            <span className={`ws-status ${wsConnected ? "online" : "offline"}`}>
              <span className="ws-dot" aria-hidden="true" />
              <span>{wsConnected ? "Live" : "Offline"}</span>
            </span>
            <span className="pill mono">{tasks.length} задач</span>
          </div>

          <button
            type="button"
            className="primary-btn auto-width"
            onClick={() => openCreateInColumn("todo")}
          >
            <IconPlus size={15} />
            <span>Новая задача</span>
          </button>
        </div>

        <div className="kanban-filters-bar">
          <div className="kanban-search">
            <IconSearch size={14} className="sidebar-search-icon" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по названию, описанию или #ID..."
              aria-label="Поиск по задачам"
            />
            {searchQuery && (
              <button
                type="button"
                className="sidebar-search-clear"
                onClick={() => setSearchQuery("")}
                aria-label="Очистить поиск"
              >
                <IconClose size={12} />
              </button>
            )}
          </div>

          <div className="priority-segment" role="group" aria-label="Фильтр по приоритету">
            <button
              type="button"
              className={`priority-seg-btn ${filterPriority === "all" ? "active" : ""}`}
              onClick={() => setFilterPriority("all")}
            >
              Все
            </button>
            <button
              type="button"
              className={`priority-seg-btn ${filterPriority === "high" ? "active" : ""}`}
              onClick={() => setFilterPriority("high")}
            >
              <span className="seg-dot high" aria-hidden="true" />
              <span>Высокий</span>
            </button>
            <button
              type="button"
              className={`priority-seg-btn ${filterPriority === "medium" ? "active" : ""}`}
              onClick={() => setFilterPriority("medium")}
            >
              <span className="seg-dot medium" aria-hidden="true" />
              <span>Средний</span>
            </button>
            <button
              type="button"
              className={`priority-seg-btn ${filterPriority === "low" ? "active" : ""}`}
              onClick={() => setFilterPriority("low")}
            >
              <span className="seg-dot low" aria-hidden="true" />
              <span>Низкий</span>
            </button>
          </div>

          <div className="kanban-filters-right">
            <CustomSelect
              value={filterAssignee}
              options={assigneeFilterOptions}
              onChange={setFilterAssignee}
              prefixIcon={<IconUser size={13} />}
              ariaLabel="Фильтр по исполнителю"
              compact
              align="right"
              className="filter-dropdown"
            />

            <CustomSelect
              value={sortMode}
              options={SORT_OPTIONS}
              onChange={setSortMode}
              prefixIcon={<IconSort size={13} />}
              ariaLabel="Сортировка задач"
              compact
              align="right"
              className="sort-dropdown"
            />

            {hasActiveFilters && (
              <button
                type="button"
                className="ghost-btn compact"
                onClick={() => {
                  setSearchQuery("");
                  setFilterPriority("all");
                  setFilterAssignee("all");
                  setSortMode("newest");
                }}
              >
                <IconClose size={12} />
                <span>Сбросить</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="kanban-grid" aria-busy="true" aria-label="Загрузка доски задач">
          {COLUMNS.map((col) => (
            <div key={col.key} className={`kanban-col ${col.colorClass}`}>
              <div className="kanban-col-header">
                <span className="kanban-col-title">
                  <span className={`col-dot ${col.colorClass}`} />
                  <span>{col.label}</span>
                </span>
              </div>
              <div className="skeleton-card" />
              <div className="skeleton-card" />
            </div>
          ))}
        </div>
      ) : (
        <div className="kanban-grid">
          {COLUMNS.map((col) => {
            const colTasks = tasks.filter((t) => t.status === col.key);
            const isDragTarget = dragOverCol === col.key && draggingId !== null;
            return (
              <section
                key={col.key}
                className={`kanban-col ${col.colorClass} ${isDragTarget ? "drag-over" : ""}`}
                aria-label={col.label}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverCol !== col.key) setDragOverCol(col.key);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDragOverCol((prev) => (prev === col.key ? null : prev));
                  }
                }}
                onDrop={() => {
                  if (draggingId !== null) {
                    handleMoveStatus(draggingId, col.key);
                    setDraggingId(null);
                  }
                  setDragOverCol(null);
                }}
              >
                <div className="kanban-col-header">
                  <span className="kanban-col-title">
                    <span className={`col-dot ${col.colorClass}`} />
                    <span>{col.label}</span>
                    <span className="pill mono">{colTasks.length}</span>
                  </span>
                  <button
                    type="button"
                    className="icon-btn-xs"
                    onClick={() => openCreateInColumn(col.key)}
                    title={`Создать задачу в «${col.label}»`}
                    aria-label={`Создать задачу в колонке ${col.label}`}
                  >
                    <IconPlus size={14} />
                  </button>
                </div>

                <div className="kanban-cards">
                  {colTasks.length === 0 ? (
                    <div className="kanban-empty-col">
                      {isDragTarget ? "Отпустите для переноса" : "Нет задач"}
                    </div>
                  ) : (
                    colTasks.map((t) => {
                      const pMeta = PRIORITY_META[t.priority] || PRIORITY_META.medium;
                      const assigneeUser = t.assignee_username
                        ? usersByName[t.assignee_username]
                        : undefined;
                      return (
                        <article
                          key={t.id}
                          className={`kanban-card ${draggingId === t.id ? "dragging" : ""}`}
                          draggable
                          tabIndex={0}
                          onDragStart={() => setDraggingId(t.id)}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setDragOverCol(null);
                          }}
                          onClick={() => openTaskModal(t)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              openTaskModal(t);
                            }
                          }}
                        >
                          <div className="kanban-card-top">
                            <span className="task-id mono">#{t.id}</span>
                            <span className={`badge ${pMeta.badgeClass}`}>{pMeta.label}</span>
                          </div>
                          <div className="kanban-card-title">{t.title}</div>
                          {t.description && (
                            <div className="kanban-card-desc">{renderTextWithMentions(t.description)}</div>
                          )}
                          <div className="kanban-card-meta">
                            {t.assignee_username ? (
                              <button
                                type="button"
                                className="assignee-chip mention-tag-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setViewingUsername(t.assignee_username!);
                                }}
                              >
                                <span className="mini-avatar">
                                  {assigneeUser?.avatar_url ? (
                                    <img src={assigneeUser.avatar_url} alt="" />
                                  ) : (
                                    t.assignee_username[0]
                                  )}
                                </span>
                                <span>@{t.assignee_username}</span>
                              </button>
                            ) : (
                              <span className="assignee-chip">
                                <span className="unassigned-label">Без владельца</span>
                              </span>
                            )}
                            <span className="comment-count mono">
                              {t.attachments && t.attachments.length > 0 && (
                                <span className="pill mono" style={{ marginRight: 6 }}>
                                  📷 {t.attachments.length}
                                </span>
                              )}
                              <IconComment size={13} />
                              <span>{t.comments_count ?? 0}</span>
                            </span>
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Create Task Modal */}
      {showCreate && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-task-title"
          onClick={() => setShowCreate(false)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 id="create-task-title">Новая задача</h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowCreate(false)}
                aria-label="Закрыть окно"
              >
                <IconClose size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateTask}>
              <div className="form-group">
                <label htmlFor="new-task-title">Название</label>
                <input
                  id="new-task-title"
                  className="field-input"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Например, Починить баг авторизации"
                  required
                  autoFocus
                />
              </div>

              <div className="form-group">
                <label htmlFor="new-task-desc">Описание</label>
                <textarea
                  id="new-task-desc"
                  className="field-textarea"
                  rows={4}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Контекст и критерии готовности..."
                />
              </div>

              <div className="form-group">
                <label>Фотографии к задаче ({newAttachments.length}/5)</label>
                <div className="task-photos-bar">
                  <label className="ghost-btn compact" style={{ cursor: "pointer" }}>
                    <IconUpload size={13} />
                    <span>{uploadingNewPhotos ? "Загрузка..." : "Добавить фото (макс. 5)"}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      multiple
                      hidden
                      disabled={uploadingNewPhotos || newAttachments.length >= 5}
                      onChange={(e) => {
                        handleUploadPhotos(
                          e.target.files,
                          newAttachments,
                          5,
                          setNewAttachments,
                          setUploadingNewPhotos
                        );
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
                {newAttachments.length > 0 && (
                  <div className="task-photos-grid">
                    {newAttachments.map((att, idx) => (
                      <div key={`${att.sha256}-${idx}`} className="task-photo-thumb">
                        <img src={att.url} alt="attachment" />
                        <button
                          type="button"
                          className="task-photo-remove"
                          onClick={() =>
                            setNewAttachments((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Удалить фото"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="form-grid-3 task-meta-grid">
                <div className="form-group">
                  <label htmlFor="new-task-status">Статус</label>
                  <CustomSelect
                    id="new-task-status"
                    value={newStatus}
                    options={STATUS_OPTIONS}
                    onChange={setNewStatus}
                    ariaLabel="Статус задачи"
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="new-task-priority">Приоритет</label>
                  <CustomSelect
                    id="new-task-priority"
                    value={newPriority}
                    options={PRIORITY_OPTIONS}
                    onChange={setNewPriority}
                    ariaLabel="Приоритет задачи"
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="new-task-assignee">Владелец</label>
                  <CustomSelect
                    id="new-task-assignee"
                    value={newAssignee}
                    options={taskAssigneeOptions}
                    onChange={setNewAssignee}
                    ariaLabel="Владелец задачи"
                    align="right"
                  />
                </div>
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => setShowCreate(false)}
                >
                  Отмена
                </button>
                <button type="submit" className="primary-btn auto-width" disabled={creating}>
                  {creating ? (
                    <>
                      <IconLoader size={14} />
                      <span>Создание...</span>
                    </>
                  ) : (
                    "Создать задачу"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Task Details & Comments Modal — Two-Column Desktop View */}
      {selectedTask && (() => {
        const creatorUser = usersByName[selectedTask.creator_username];
        const statusMeta = COLUMNS.find((c) => c.key === selectedTask.status);
        return (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="detail-task-id"
            onClick={() => {
              setSelectedTask(null);
              setConfirmDelete(false);
              setIsEditingDesc(false);
            }}
          >
            <div className="task-modal-shell" onClick={(e) => e.stopPropagation()}>
              {/* Top Header */}
              <div className="task-modal-topbar">
                <div className="task-modal-breadcrumb">
                  <span id="detail-task-id" className="task-modal-id mono">
                    TASK-{selectedTask.id}
                  </span>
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
                  {detailsDirty && (
                    <div className="task-dirty-actions">
                      <button
                        type="button"
                        className="ghost-btn compact"
                        onClick={() => {
                          setEditTitle(selectedTask.title);
                          setEditDesc(selectedTask.description || "");
                          setEditAttachments(selectedTask.attachments || []);
                          setIsEditingDesc(false);
                        }}
                      >
                        Отменить
                      </button>
                      <button
                        type="button"
                        className="primary-btn auto-width compact"
                        onClick={handleSaveDetails}
                        disabled={savingDetails || !editTitle.trim()}
                      >
                        {savingDetails ? <IconLoader size={13} /> : <IconCheck size={13} />}
                        <span>{savingDetails ? "Сохранение..." : "Сохранить"}</span>
                      </button>
                    </div>
                  )}

                  {confirmDelete ? (
                    <div className="confirm-inline">
                      <span className="confirm-text">Удалить?</span>
                      <button
                        type="button"
                        className="danger-btn compact"
                        onClick={handleDeleteSelected}
                      >
                        Да
                      </button>
                      <button
                        type="button"
                        className="ghost-btn compact"
                        onClick={() => setConfirmDelete(false)}
                      >
                        Нет
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="ghost-btn compact danger-hover"
                      onClick={() => setConfirmDelete(true)}
                    >
                      <IconTrash size={13} />
                      <span>Удалить</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      setSelectedTask(null);
                      setConfirmDelete(false);
                      setIsEditingDesc(false);
                    }}
                    aria-label="Закрыть задачу"
                  >
                    <IconClose size={16} />
                  </button>
                </div>
              </div>

              {/* Two-Column Body */}
              <div className="task-modal-body">
                {/* Main Left Column */}
                <div className="task-modal-main">
                  <input
                    id="detail-title"
                    className="task-hero-title-input"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="Название задачи..."
                    aria-label="Название задачи"
                  />

                  {/* Description Block */}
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
                        id="detail-desc"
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
                        <MarkdownContent content={editDesc} />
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

                  {/* Attachments Gallery */}
                  <div className="task-section">
                    <div className="task-section-head">
                      <span className="section-label" style={{ marginBottom: 0 }}>
                        Вложения ({editAttachments.length}/5)
                      </span>
                      <label className="ghost-btn compact upload-label">
                        {uploadingEditPhotos ? <IconLoader size={12} /> : <IconUpload size={12} />}
                        <span>{uploadingEditPhotos ? "Загрузка..." : "Добавить фото"}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          multiple
                          hidden
                          disabled={uploadingEditPhotos || editAttachments.length >= 5}
                          onChange={(e) => {
                            handleUploadPhotos(
                              e.target.files,
                              editAttachments,
                              5,
                              setEditAttachments,
                              setUploadingEditPhotos
                            );
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>

                    {photoError && (
                      <div className="error-banner compact-banner" style={{ margin: "0 0 8px" }}>
                        <span>{photoError}</span>
                        <button
                          type="button"
                          className="icon-btn-xs"
                          onClick={() => setPhotoError(null)}
                          aria-label="Скрыть ошибку"
                        >
                          <IconClose size={12} />
                        </button>
                      </div>
                    )}

                    {editAttachments.length === 0 ? (
                      <p className="muted-note">Нет прикреплённых изображений.</p>
                    ) : (
                      <div className="task-gallery-grid">
                        {editAttachments.map((att, idx) => (
                          <div key={`${att.sha256}-${idx}`} className="task-gallery-item">
                            <img
                              src={att.url}
                              alt="Вложение задачи"
                              onClick={() => setLightboxUrl(att.url)}
                            />
                            <button
                              type="button"
                              className="task-gallery-remove"
                              onClick={() =>
                                setEditAttachments((prev) => prev.filter((_, i) => i !== idx))
                              }
                              title="Удалить фото"
                              aria-label="Удалить фото"
                            >
                              <IconClose size={11} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Comments Section */}
                  <div className="task-section task-comments-block">
                    <div className="task-section-head">
                      <span className="section-label" style={{ marginBottom: 0 }}>
                        Комментарии ({(selectedTask.comments || []).length})
                      </span>
                    </div>

                    <div className="task-comments-feed">
                      {(selectedTask.comments || []).length === 0 ? (
                        <p className="muted-note">
                          Пока нет комментариев. Можно упомянуть коллегу через @username.
                        </p>
                      ) : (
                        (selectedTask.comments || []).map((c) => {
                          const authorUser = usersByName[c.author_username];
                          return (
                            <div key={c.id} className="task-comment-card">
                              <div className="task-comment-avatar">
                                <span className="mini-avatar">
                                  {authorUser?.avatar_url ? (
                                    <img src={authorUser.avatar_url} alt="" />
                                  ) : (
                                    c.author_username[0]
                                  )}
                                </span>
                              </div>
                              <div className="task-comment-content">
                                <div className="comment-head">
                                  <button
                                    type="button"
                                    className="mention-tag-btn comment-author-btn"
                                    onClick={() => setViewingUsername(c.author_username)}
                                  >
                                    @{c.author_username}
                                  </button>
                                  <div className="comment-head-right">
                                    <span className="muted-meta mono">
                                      {formatTaskDate(c.created_at)}
                                    </span>
                                    {currentUsername && c.author_username === currentUsername && (
                                      <button
                                        type="button"
                                        className="icon-btn-xs danger"
                                        onClick={() => handleDeleteComment(c.id)}
                                        title="Удалить комментарий"
                                        aria-label="Удалить свой комментарий"
                                      >
                                        <IconTrash size={12} />
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {c.content && (
                                  <div className="comment-body">
                                    {renderTextWithMentions(c.content)}
                                  </div>
                                )}

                                {c.attachments && c.attachments.length > 0 && (
                                  <div className="task-comment-photos">
                                    {c.attachments.map((att, idx) => (
                                      <img
                                        key={`${att.sha256}-${idx}`}
                                        src={att.url}
                                        alt="Вложение комментария"
                                        className="task-comment-img"
                                        onClick={() => setLightboxUrl(att.url)}
                                      />
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Unified Comment Composer */}
                    <div className="task-comment-composer">
                      {commentAttachments.length > 0 && (
                        <div className="task-comment-previews">
                          {commentAttachments.map((att, idx) => (
                            <div key={`${att.sha256}-${idx}`} className="att-thumb-wrap compact-thumb">
                              <img src={att.url} alt="Предпросмотр" />
                              <button
                                type="button"
                                className="att-remove-btn"
                                onClick={() =>
                                  setCommentAttachments((prev) => prev.filter((_, i) => i !== idx))
                                }
                                aria-label="Удалить фото"
                              >
                                <IconClose size={10} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <form onSubmit={handleAddComment} className="task-comment-form">
                        <label
                          className="composer-icon-btn upload-label"
                          title={`Прикрепить фото (${commentAttachments.length}/2)`}
                        >
                          {uploadingCommentPhotos ? (
                            <IconLoader size={15} />
                          ) : (
                            <IconImage size={15} />
                          )}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            multiple
                            hidden
                            disabled={uploadingCommentPhotos || commentAttachments.length >= 2}
                            onChange={(e) => {
                              handleUploadPhotos(
                                e.target.files,
                                commentAttachments,
                                2,
                                setCommentAttachments,
                                setUploadingCommentPhotos
                              );
                              e.target.value = "";
                            }}
                          />
                        </label>
                        <input
                          value={commentText}
                          onChange={(e) => setCommentText(e.target.value)}
                          onPaste={(e) => {
                            const files = e.clipboardData.files;
                            if (files && files.length > 0) {
                              const images = Array.from(files).filter((f) =>
                                f.type.startsWith("image/")
                              );
                              if (images.length > 0) {
                                e.preventDefault();
                                handleUploadPhotos(
                                  files,
                                  commentAttachments,
                                  2,
                                  setCommentAttachments,
                                  setUploadingCommentPhotos
                                );
                              }
                            }
                          }}
                          placeholder="Написать комментарий (можно @упомянуть или вставить фото)..."
                          disabled={addingComment}
                          aria-label="Текст комментария"
                        />
                        <button
                          type="submit"
                          className="primary-btn auto-width compact"
                          disabled={
                            addingComment ||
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

                {/* Right Properties Sidebar */}
                <aside className="task-modal-sidebar" aria-label="Свойства задачи">
                  <div className="section-label">Свойства</div>

                  <div className="task-prop-group">
                    <label htmlFor="detail-status">Статус</label>
                    <CustomSelect
                      id="detail-status"
                      value={selectedTask.status}
                      options={STATUS_OPTIONS}
                      onChange={(status) => handleUpdateSelected({ status })}
                      ariaLabel="Статус задачи"
                      align="right"
                    />
                  </div>

                  <div className="task-prop-group">
                    <label htmlFor="detail-priority">Приоритет</label>
                    <CustomSelect
                      id="detail-priority"
                      value={selectedTask.priority}
                      options={PRIORITY_OPTIONS}
                      onChange={(priority) => handleUpdateSelected({ priority })}
                      ariaLabel="Приоритет задачи"
                      align="right"
                    />
                  </div>

                  <div className="task-prop-group">
                    <label htmlFor="detail-assignee">Исполнитель</label>
                    <CustomSelect
                      id="detail-assignee"
                      value={selectedTask.assignee_username || ""}
                      options={taskAssigneeOptions}
                      onChange={(val) =>
                        handleUpdateSelected({ assignee_username: val || null })
                      }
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
                        onClick={() => setViewingUsername(selectedTask.creator_username)}
                      >
                        <span className="mini-avatar">
                          {creatorUser?.avatar_url ? (
                            <img src={creatorUser.avatar_url} alt="" />
                          ) : (
                            selectedTask.creator_username[0]
                          )}
                        </span>
                        <span>@{selectedTask.creator_username}</span>
                      </button>
                    </div>

                    <div className="task-info-row">
                      <span className="task-info-label">Создано</span>
                      <span className="task-info-val mono">
                        {formatTaskDate(selectedTask.created_at)}
                      </span>
                    </div>

                    <div className="task-info-row">
                      <span className="task-info-label">Обновлено</span>
                      <span className="task-info-val mono">
                        {formatTaskDate(selectedTask.updated_at)}
                      </span>
                    </div>

                    <div className="task-info-row">
                      <span className="task-info-label">Вложения</span>
                      <span className="task-info-val mono">{editAttachments.length} / 5</span>
                    </div>
                  </div>
                </aside>
              </div>
            </div>
          </div>
        );
      })()}

      {lightboxUrl && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 90 }}
          role="dialog"
          aria-modal="true"
          aria-label="Просмотр изображения"
          onClick={() => setLightboxUrl(null)}
        >
          <div className="lightbox-wrap" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="lightbox-close"
              onClick={() => setLightboxUrl(null)}
              aria-label="Закрыть просмотр"
            >
              <IconClose size={18} />
            </button>
            <img src={lightboxUrl} alt="Просмотр изображения" className="lightbox-img" />
          </div>
        </div>
      )}

      {viewingUsername && (
        <UserProfileViewerModal
          username={viewingUsername}
          onClose={() => setViewingUsername(null)}
        />
      )}
    </div>
  );
}
