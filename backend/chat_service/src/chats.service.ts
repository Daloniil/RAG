import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import { RedisService } from "./redis.service";

export interface ReplyPreview {
  id: string;
  role: string;
  content: string;
}

export interface AttachmentRecord {
  url: string;
  contentType: string;
  sha256: string;
}

export interface ChatMessageRecord {
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  content: string;
  attachments?: AttachmentRecord[];
  trace_json?: unknown[] | null;
  created_at: string;
  edited_at?: string | null;
  reply_to?: ReplyPreview | null;
  reactions: Record<string, number[]>;
}

export interface ChatSessionRecord {
  id: string;
  title: string;
  type?: "normal" | "ephemeral";
  created_at: string;
  updated_at: string;
  updated_at_ts: number;
  summary?: string;
  summarized_count?: number;
}

const LEGACY_EMOJI_TO_CODE: Record<string, string> = {
  "👍": "thumbs_up",
  "❤️": "heart",
  "😂": "laugh",
  "🔥": "fire",
  "👀": "eyes",
  "🎉": "tada",
};

const ALLOWED_REACTION_CODES = new Set<string>(Object.values(LEGACY_EMOJI_TO_CODE));

function normalizeReactionCode(input: string): string | null {
  const trimmed = input.trim();
  if (ALLOWED_REACTION_CODES.has(trimmed)) {
    return trimmed;
  }
  return LEGACY_EMOJI_TO_CODE[trimmed] ?? null;
}

function normalizeReactionsMap(raw: Record<string, number[]> | undefined): Record<string, number[]> {
  const normalized: Record<string, number[]> = {};
  if (!raw) return normalized;
  for (const [key, users] of Object.entries(raw)) {
    const code = normalizeReactionCode(key);
    if (!code || !Array.isArray(users) || users.length === 0) continue;
    const merged = new Set<number>([...(normalized[code] || []), ...users]);
    normalized[code] = Array.from(merged);
  }
  return normalized;
}

@Injectable()
export class ChatsService {
  constructor(private readonly redis: RedisService) {}

  private chatsKey(userId: number): string {
    return `user:${userId}:chats`;
  }

  private messagesKey(userId: number, chatId: string): string {
    return `user:${userId}:chat:${chatId}:messages`;
  }

  async listChats(userId: number): Promise<ChatSessionRecord[]> {
    const rawMap = await this.redis.client.hgetall(this.chatsKey(userId));
    const chats = Object.values(rawMap)
      .map((v) => JSON.parse(v) as ChatSessionRecord)
      .filter((c) => c.type !== "ephemeral");
    chats.sort((a, b) => (b.updated_at_ts || 0) - (a.updated_at_ts || 0));
    return chats;
  }

  async getChat(userId: number, chatId: string): Promise<ChatSessionRecord | null> {
    const raw = await this.redis.client.hget(this.chatsKey(userId), chatId);
    return raw ? (JSON.parse(raw) as ChatSessionRecord) : null;
  }

  async createChat(
    userId: number,
    title = "Новый чат",
    type: "normal" | "ephemeral" = "normal"
  ): Promise<ChatSessionRecord> {
    const nowIso = new Date().toISOString();
    const chat: ChatSessionRecord = {
      id: randomUUID().replace(/-/g, "").slice(0, 12),
      title: title.trim() || "Новый чат",
      type: type === "ephemeral" ? "ephemeral" : "normal",
      created_at: nowIso,
      updated_at: nowIso,
      updated_at_ts: Date.now() / 1000,
      summary: "",
      summarized_count: 0,
    };
    await this.redis.client.hset(this.chatsKey(userId), chat.id, JSON.stringify(chat));
    return chat;
  }

  async deleteChat(userId: number, chatId: string): Promise<boolean> {
    const removed = await this.redis.client.hdel(this.chatsKey(userId), chatId);
    await this.redis.client.del(this.messagesKey(userId, chatId));
    return removed > 0;
  }

  async getMessages(
    userId: number,
    chatId: string,
    limit = 25,
    beforeId?: string
  ): Promise<{
    messages: ChatMessageRecord[];
    has_more: boolean;
    next_cursor: string | null;
    total: number;
  }> {
    const chat = await this.getChat(userId, chatId);
    if (!chat) {
      throw new NotFoundException("Chat not found");
    }

    const key = this.messagesKey(userId, chatId);
    const total = await this.redis.client.llen(key);
    if (total === 0) {
      return { messages: [], has_more: false, next_cursor: null, total: 0 };
    }

    const safeLimit = Math.min(Math.max(limit, 1), 100);
    let endIdx = total - 1;

    if (beforeId) {
      // Scan backwards in chunks or full list to locate cursor index
      const allRaw = await this.redis.client.lrange(key, 0, -1);
      const foundIdx = allRaw.findIndex((raw) => (JSON.parse(raw) as ChatMessageRecord).id === beforeId);
      if (foundIdx === -1) {
        return { messages: [], has_more: false, next_cursor: null, total };
      }
      endIdx = foundIdx - 1;
      if (endIdx < 0) {
        return { messages: [], has_more: false, next_cursor: null, total };
      }
      const startIdx = Math.max(0, endIdx - safeLimit + 1);
      const slice = allRaw.slice(startIdx, endIdx + 1).map((item) => {
        const parsed = JSON.parse(item) as ChatMessageRecord;
        parsed.reactions = normalizeReactionsMap(parsed.reactions);
        return parsed;
      });
      return {
        messages: slice,
        has_more: startIdx > 0,
        next_cursor: slice.length > 0 && startIdx > 0 ? slice[0].id : null,
        total,
      };
    }

    const startIdx = Math.max(0, total - safeLimit);
    const rawItems = await this.redis.client.lrange(key, startIdx, endIdx);
    const messages = rawItems.map((item) => {
      const parsed = JSON.parse(item) as ChatMessageRecord;
      parsed.reactions = normalizeReactionsMap(parsed.reactions);
      return parsed;
    });

    return {
      messages,
      has_more: startIdx > 0,
      next_cursor: messages.length > 0 && startIdx > 0 ? messages[0].id : null,
      total,
    };
  }

  private async getAllMessagesRaw(userId: number, chatId: string): Promise<ChatMessageRecord[]> {
    const chat = await this.getChat(userId, chatId);
    if (!chat) {
      throw new NotFoundException("Chat not found");
    }
    const rawItems = await this.redis.client.lrange(this.messagesKey(userId, chatId), 0, -1);
    return rawItems.map((item) => {
      const parsed = JSON.parse(item) as ChatMessageRecord;
      parsed.reactions = normalizeReactionsMap(parsed.reactions);
      return parsed;
    });
  }

  async appendMessage(
    userId: number,
    chatId: string,
    input: {
      role: "user" | "assistant";
      content: string;
      attachments?: AttachmentRecord[];
      trace_json?: unknown[] | null;
      reply_to_id?: string | null;
    }
  ): Promise<ChatMessageRecord> {
    const chat = await this.getChat(userId, chatId);
    if (!chat) {
      throw new NotFoundException("Chat not found");
    }

    let replyTo: ReplyPreview | null = null;
    if (input.reply_to_id) {
      const existing = await this.getAllMessagesRaw(userId, chatId);
      const target = existing.find((m) => m.id === input.reply_to_id);
      if (target) {
        replyTo = {
          id: target.id,
          role: target.role,
          content: target.content.slice(0, 140),
        };
      }
    }

    const safeAttachments = Array.isArray(input.attachments) ? input.attachments.slice(0, 10) : [];
    const nowIso = new Date().toISOString();
    const msg: ChatMessageRecord = {
      id: randomUUID().replace(/-/g, "").slice(0, 12),
      chat_id: chatId,
      role: input.role,
      content: input.content,
      attachments: safeAttachments,
      trace_json: input.trace_json ?? null,
      created_at: nowIso,
      edited_at: null,
      reply_to: replyTo,
      reactions: {},
    };

    await this.redis.client.rpush(this.messagesKey(userId, chatId), JSON.stringify(msg));

    chat.updated_at = nowIso;
    chat.updated_at_ts = Date.now() / 1000;
    if (input.role === "user" && chat.title === "Новый чат") {
      const preview = input.content.trim().replace(/\n/g, " ");
      chat.title = preview.length > 42 ? `${preview.slice(0, 42)}...` : preview;
    }
    await this.redis.client.hset(this.chatsKey(userId), chatId, JSON.stringify(chat));

    return msg;
  }

  async editMessage(
    userId: number,
    chatId: string,
    msgId: string,
    newContent: string
  ): Promise<ChatMessageRecord> {
    const trimmed = newContent.trim();
    if (!trimmed) {
      throw new BadRequestException("Message content cannot be empty");
    }
    const messages = await this.getAllMessagesRaw(userId, chatId);
    const index = messages.findIndex((m) => m.id === msgId);
    if (index === -1) {
      throw new NotFoundException("Message not found");
    }

    const target = messages[index];
    if (target.role !== "user") {
      throw new BadRequestException("Only user messages can be edited");
    }

    target.content = trimmed;
    target.edited_at = new Date().toISOString();
    await this.redis.client.lset(this.messagesKey(userId, chatId), index, JSON.stringify(target));
    return target;
  }

  async toggleReaction(
    userId: number,
    chatId: string,
    msgId: string,
    emoji: string
  ): Promise<ChatMessageRecord> {
    const code = normalizeReactionCode(emoji);
    if (!code) {
      throw new BadRequestException("Unsupported reaction code");
    }
    const messages = await this.getAllMessagesRaw(userId, chatId);
    const index = messages.findIndex((m) => m.id === msgId);
    if (index === -1) {
      throw new NotFoundException("Message not found");
    }

    const target = messages[index];
    const current = normalizeReactionsMap(target.reactions);
    const users = new Set<number>(current[code] || []);
    if (users.has(userId)) {
      users.delete(userId);
    } else {
      users.add(userId);
    }
    if (users.size === 0) {
      delete current[code];
    } else {
      current[code] = Array.from(users);
    }
    target.reactions = current;

    await this.redis.client.lset(this.messagesKey(userId, chatId), index, JSON.stringify(target));
    return target;
  }

  async updateSummary(
    userId: number,
    chatId: string,
    summary: string,
    summarizedCount: number
  ): Promise<ChatSessionRecord> {
    const chat = await this.getChat(userId, chatId);
    if (!chat) {
      throw new NotFoundException("Chat not found");
    }
    chat.summary = summary.trim();
    chat.summarized_count = Math.max(0, summarizedCount);
    await this.redis.client.hset(this.chatsKey(userId), chatId, JSON.stringify(chat));
    return chat;
  }

  async getMessagesSlice(
    userId: number,
    chatId: string,
    startIdx: number,
    endIdx: number
  ): Promise<ChatMessageRecord[]> {
    const rawItems = await this.redis.client.lrange(this.messagesKey(userId, chatId), startIdx, endIdx);
    return rawItems.map((item) => JSON.parse(item) as ChatMessageRecord);
  }

  async listAttachments(userId: number, chatId: string, limit = 20, offset = 0) {
    const chat = await this.getChat(userId, chatId);
    if (!chat) {
      throw new NotFoundException("Chat not found");
    }
    const rawItems = await this.redis.client.lrange(this.messagesKey(userId, chatId), 0, -1);
    const all: Array<{
      url: string;
      contentType: string;
      sha256: string;
      message_id: string;
      role: "user" | "assistant";
      created_at: string;
    }> = [];
    for (const raw of rawItems) {
      const msg = JSON.parse(raw) as ChatMessageRecord;
      for (const att of msg.attachments || []) {
        all.push({
          url: att.url,
          contentType: att.contentType,
          sha256: att.sha256,
          message_id: msg.id,
          role: msg.role,
          created_at: msg.created_at,
        });
      }
    }
    all.reverse();
    const safeLimit = Math.max(1, Math.min(limit || 20, 100));
    const safeOffset = Math.max(0, offset || 0);
    const items = all.slice(safeOffset, safeOffset + safeLimit);
    return {
      total: all.length,
      has_more: safeOffset + items.length < all.length,
      items,
    };
  }

  async searchMessages(userId: number, chatId: string, query: string) {
    const chat = await this.getChat(userId, chatId);
    if (!chat) {
      throw new NotFoundException("Chat not found");
    }
    const q = (query || "").trim().toLowerCase();
    if (!q) {
      return { total: 0, items: [] };
    }
    const rawItems = await this.redis.client.lrange(this.messagesKey(userId, chatId), 0, -1);
    const matches: ChatMessageRecord[] = [];
    for (const raw of rawItems) {
      const msg = JSON.parse(raw) as ChatMessageRecord;
      if ((msg.content || "").toLowerCase().includes(q)) {
        matches.push(msg);
      }
    }
    matches.reverse();
    return { total: matches.length, items: matches.slice(0, 100) };
  }

  async getChatInfo(userId: number, chatId: string) {
    const chat = await this.getChat(userId, chatId);
    if (!chat) {
      throw new NotFoundException("Chat not found");
    }
    const rawItems = await this.redis.client.lrange(this.messagesKey(userId, chatId), 0, -1);
    let totalAttachments = 0;
    const taskIds = new Set<number>();
    const urls = new Set<string>();
    let firstAt: string | null = null;
    let lastAt: string | null = null;

    for (let i = 0; i < rawItems.length; i++) {
      const msg = JSON.parse(rawItems[i]) as ChatMessageRecord;
      if (i === 0) firstAt = msg.created_at;
      lastAt = msg.created_at;
      totalAttachments += (msg.attachments || []).length;
      const text = msg.content || "";
      for (const m of text.matchAll(/(?:\/board\?[^\s)]*\btask=|Задача\s*#|Задачу\s*#|Task\s*#|TASK-)(\d+)/gi)) {
        taskIds.add(Number(m[1]));
      }
      for (const m of text.matchAll(/https?:\/\/[^\s)]+/gi)) {
        urls.add(m[0]);
      }
    }

    return {
      total_messages: rawItems.length,
      total_attachments: totalAttachments,
      total_links: taskIds.size + urls.size,
      first_message_at: firstAt,
      last_message_at: lastAt,
    };
  }

  async listLinks(userId: number, chatId: string) {
    const chat = await this.getChat(userId, chatId);
    if (!chat) {
      throw new NotFoundException("Chat not found");
    }
    const rawItems = await this.redis.client.lrange(this.messagesKey(userId, chatId), 0, -1);
    const taskMap = new Map<number, { id: number; message_id: string; created_at: string }>();
    const urlMap = new Map<string, { url: string; message_id: string; created_at: string }>();

    for (const raw of rawItems) {
      const msg = JSON.parse(raw) as ChatMessageRecord;
      const text = msg.content || "";
      for (const m of text.matchAll(/(?:\/board\?[^\s)]*\btask=|Задача\s*#|Задачу\s*#|Task\s*#|TASK-)(\d+)/gi)) {
        const id = Number(m[1]);
        if (Number.isInteger(id) && id > 0) {
          taskMap.set(id, { id, message_id: msg.id, created_at: msg.created_at });
        }
      }
      for (const m of text.matchAll(/https?:\/\/[^\s)]+/gi)) {
        const url = m[0];
        if (!urlMap.has(url)) {
          urlMap.set(url, { url, message_id: msg.id, created_at: msg.created_at });
        }
      }
    }

    const tasks = Array.from(taskMap.values()).reverse();
    const urls = Array.from(urlMap.values()).reverse();
    return { total: tasks.length + urls.length, tasks, urls };
  }
}
