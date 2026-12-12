export interface User {
  id: number;
  username: string;
  email: string;
  avatar_url?: string | null;
  position?: string | null;
  department?: string | null;
  bio?: string | null;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: User;
}

export interface TraceStep {
  step: number;
  node: "rag_retrieve" | "agent_llm" | "tool_execution" | string;
  status: "ok" | "validation_error" | "error" | string;
  duration_ms: number;
  details: Record<string, unknown>;
}

export interface ChatSession {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface ReplyPreview {
  id: string;
  role: string;
  content: string;
}

export interface ChatAttachment {
  url: string;
  contentType: string;
  sha256: string;
  cached?: boolean;
}

export interface ChatMessage {
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  content: string;
  attachments?: ChatAttachment[];
  trace_json?: TraceStep[] | null;
  created_at: string;
  edited_at?: string | null;
  reply_to?: ReplyPreview | null;
  reactions?: Record<string, number[]>;
}

export interface ChatResponse {
  chat: ChatSession;
  user_message: ChatMessage;
  assistant_message: ChatMessage;
  profile_updated?: boolean;
  trace: TraceStep[];
}

export interface PaginatedMessages {
  messages: ChatMessage[];
  has_more: boolean;
  next_cursor: string | null;
  total: number;
}

export interface ToolSchema {
  name: string;
  description: string;
  parameters: {
    properties?: Record<string, { type?: string; description?: string; enum?: string[]; default?: unknown }>;
    required?: string[];
  };
}

export interface MemoryItem {
  id: string;
  text: string;
  category: string;
  created_at?: number;
}

export interface IndexedDocItem {
  id: number;
  file_path: string;
  file_name: string;
  chunk_count: number;
  status: string;
  updated_at: string;
}

export type BoardTaskStatus = "todo" | "in_progress" | "review" | "done";
export type BoardTaskPriority = "low" | "medium" | "high";

export interface BoardUser {
  id: number;
  username: string;
  email: string;
  avatar_url?: string | null;
  position?: string | null;
}

export interface BoardTaskComment {
  id: number;
  task_id: number;
  author_username: string;
  content: string;
  mentions: string[];
  attachments?: ChatAttachment[];
  created_at: string;
}

export interface BoardTask {
  id: number;
  title: string;
  description: string;
  status: BoardTaskStatus;
  priority: BoardTaskPriority;
  creator_username: string;
  assignee_username: string | null;
  due_date: string | null;
  attachments?: ChatAttachment[];
  created_at: string;
  updated_at: string;
  comments_count?: number;
  comments?: BoardTaskComment[];
}

export interface TaskItem {
  id: number;
  title: string;
  priority: "low" | "medium" | "high" | string;
  due_date: string;
  status: string;
  created_at: string;
}

export interface DmTaskRef {
  id: number;
  title: string;
  status: string;
  priority: string;
}

export interface DmReplyPreview {
  id: number;
  sender_username: string;
  content: string;
}

export interface DmMessage {
  id: number;
  sender_username: string;
  recipient_username: string;
  content: string;
  attachments: ChatAttachment[];
  task_refs: DmTaskRef[];
  reply_to_id?: number | null;
  reply_preview?: DmReplyPreview | null;
  reactions?: Record<string, string[]>;
  forwarded_from?: string | null;
  edited_at?: string | null;
  read_at: string | null;
  created_at: string;
}

export interface DmConversation {
  username: string;
  email: string;
  avatar_url?: string | null;
  position?: string | null;
  department?: string | null;
  unread_count: number;
  last_message: DmMessage | null;
}
