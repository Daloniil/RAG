import {
  AuthResponse,
  BoardTask,
  BoardTaskComment,
  BoardUser,
  ChatAttachment,
  ChatMessage,
  ChatResponse,
  ChatSession,
  IndexedDocItem,
  MemoryItem,
  PaginatedMessages,
  ToolSchema,
  User,
} from "./types";

const TOKEN_KEY = "ai_agent_access_token";

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const res = await fetch(path, { ...options, headers });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(errBody.detail || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  register(username: string, email: string, password: string) {
    return request<AuthResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, email, password }),
    });
  },
  login(email: string, password: string) {
    return request<AuthResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },
  me() {
    return request<User>("/api/auth/me");
  },
  updateProfile(payload: {
    username?: string;
    avatar_url?: string;
    position?: string;
    department?: string;
    bio?: string;
  }) {
    return request<User>("/api/auth/profile", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },
  uploadAvatar(dataUrl: string) {
    return request<User>("/api/auth/profile/avatar", {
      method: "POST",
      body: JSON.stringify({ data_url: dataUrl }),
    });
  },
  transcribeAudio(audioBase64: string, contentType = "audio/webm", language = "ru") {
    return request<{ text: string }>("/api/audio/transcriptions", {
      method: "POST",
      body: JSON.stringify({
        audio_base64: audioBase64,
        content_type: contentType,
        language,
      }),
    });
  },
  getChats() {
    return request<ChatSession[]>("/api/chats");
  },
  createChat(title = "Новый чат", type: "normal" | "ephemeral" = "normal") {
    return request<ChatSession>("/api/chats", {
      method: "POST",
      body: JSON.stringify({ title, type }),
    });
  },
  deleteChat(chatId: string) {
    return request<{ deleted: boolean }>(`/api/chats/${encodeURIComponent(chatId)}`, {
      method: "DELETE",
    });
  },
  getChatMessages(chatId: string, limit = 25, beforeId?: string | null) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (beforeId) params.set("before_id", beforeId);
    return request<PaginatedMessages>(
      `/api/chats/${encodeURIComponent(chatId)}/messages?${params.toString()}`
    );
  },
  sendMessage(
    chatId: string,
    message: string,
    replyToId?: string | null,
    attachments: ChatAttachment[] = []
  ) {
    return request<ChatResponse>(`/api/chats/${encodeURIComponent(chatId)}/messages`, {
      method: "POST",
      body: JSON.stringify({
        message,
        reply_to_id: replyToId || null,
        attachments: attachments.map(({ url, contentType, sha256 }) => ({
          url,
          contentType,
          sha256,
        })),
      }),
    });
  },
  checkMediaHashes(hashes: string[]) {
    return request<{ results: Record<string, { url: string; contentType: string } | null> }>(
      "/api/media/check",
      {
        method: "POST",
        body: JSON.stringify({ hashes }),
      }
    );
  },
  uploadMedia(dataUrl: string) {
    return request<ChatAttachment>("/api/media/upload", {
      method: "POST",
      body: JSON.stringify({ data_url: dataUrl }),
    });
  },
  editMessage(chatId: string, msgId: string, content: string) {
    return request<ChatMessage>(
      `/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(msgId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ content }),
      }
    );
  },
  toggleReaction(chatId: string, msgId: string, emoji: string) {
    return request<ChatMessage>(
      `/api/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(msgId)}/reactions`,
      {
        method: "POST",
        body: JSON.stringify({ emoji }),
      }
    );
  },
  getTools() {
    return request<{ tools: ToolSchema[] }>("/api/tools");
  },
  getMemory() {
    return request<{ namespace: string; memories: MemoryItem[] }>("/api/memory");
  },
  deleteMemory(vectorId: string) {
    return request<{ deleted: boolean; id: string }>(`/api/memory/${encodeURIComponent(vectorId)}`, {
      method: "DELETE",
    });
  },
  getDocs() {
    return request<IndexedDocItem[]>("/api/docs");
  },
  syncDocs() {
    return request<{ status: string; stats: Record<string, unknown> }>("/api/docs/sync", {
      method: "POST",
    });
  },
  getUserProfileByUsername(username: string) {
    return request<User>(`/api/users/${encodeURIComponent(username)}/profile`);
  },
  getBoardUsers() {
    return request<BoardUser[]>("/api/board-users");
  },
  getBoardTasks(params?: {
    search?: string;
    priority?: string;
    assignee_username?: string;
    sort?: string;
    status?: string;
  }) {
    const qs = new URLSearchParams();
    if (params?.search?.trim()) qs.set("search", params.search.trim());
    if (params?.priority && params.priority !== "all") qs.set("priority", params.priority);
    if (params?.assignee_username && params.assignee_username !== "all") {
      qs.set("assignee_username", params.assignee_username);
    }
    if (params?.sort) qs.set("sort", params.sort);
    if (params?.status) qs.set("status", params.status);
    const query = qs.toString();
    return request<BoardTask[]>(`/api/board-tasks${query ? `?${query}` : ""}`);
  },
  getBoardTask(taskId: number) {
    return request<BoardTask>(`/api/board-tasks/${taskId}`);
  },
  createBoardTask(payload: {
    title: string;
    description?: string;
    status?: string;
    priority?: string;
    assignee_username?: string | null;
    attachments?: ChatAttachment[];
  }) {
    return request<BoardTask>("/api/board-tasks", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  updateBoardTask(
    taskId: number,
    payload: {
      title?: string;
      description?: string;
      status?: string;
      priority?: string;
      assignee_username?: string | null;
      attachments?: ChatAttachment[];
    }
  ) {
    return request<BoardTask>(`/api/board-tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },
  deleteBoardTask(taskId: number) {
    return request<{ deleted: boolean; id: number }>(`/api/board-tasks/${taskId}`, {
      method: "DELETE",
    });
  },
  addBoardComment(taskId: number, content: string, attachments?: ChatAttachment[]) {
    return request<BoardTaskComment>(`/api/board-tasks/${taskId}/comments`, {
      method: "POST",
      body: JSON.stringify({ content, attachments: attachments || [] }),
    });
  },
  deleteBoardComment(taskId: number, commentId: number) {
    return request<{ deleted: boolean; id: number; task_id: number }>(
      `/api/board-tasks/${taskId}/comments/${commentId}`,
      { method: "DELETE" }
    );
  },
};
