import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";
import { DmGateway } from "./dm.gateway";
import {
  DmAttachment,
  DmMessageEntity,
  DmReplyPreview,
  DmTaskRef,
} from "./entities/dm-message.entity";
import { UserEntity } from "./entities/user.entity";

const MAX_DM_ATTACHMENTS = 5;

function guessContentTypeFromUrl(url: string): string {
  const lower = url.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function sanitizeAttachments(raw: unknown): DmAttachment[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new BadRequestException("attachments must be an array");
  }
  if (raw.length > MAX_DM_ATTACHMENTS) {
    throw new BadRequestException(`Maximum ${MAX_DM_ATTACHMENTS} attachments allowed per message`);
  }
  const clean: DmAttachment[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      const url = item.trim();
      if (!url.startsWith("/media/") && !url.startsWith("/avatars/")) {
        throw new BadRequestException("Invalid attachment URL");
      }
      clean.push({ url, contentType: guessContentTypeFromUrl(url), sha256: "" });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const url = typeof obj.url === "string" ? obj.url.trim() : "";
    const contentType =
      typeof obj.contentType === "string" && obj.contentType.trim()
        ? obj.contentType.trim()
        : guessContentTypeFromUrl(url);
    const sha256 = typeof obj.sha256 === "string" ? obj.sha256.trim() : "";
    if (!url.startsWith("/media/") && !url.startsWith("/avatars/")) {
      throw new BadRequestException("Invalid attachment URL");
    }
    clean.push({ url, contentType, sha256 });
  }
  return clean;
}

function extractTaskIdsFromText(text: string): number[] {
  const ids: number[] = [];
  const regex = /(?:^|[\s(])#(\d+)\b/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const num = Number(match[1]);
    if (Number.isInteger(num) && num > 0) ids.push(num);
  }
  return ids;
}

@Injectable()
export class DmService implements OnModuleInit {
  constructor(
    @InjectRepository(DmMessageEntity)
    private readonly dmRepo: Repository<DmMessageEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    private readonly dataSource: DataSource,
    private readonly gateway: DmGateway
  ) {}

  async onModuleInit() {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS dm_messages (
        id SERIAL PRIMARY KEY,
        sender_username VARCHAR(64) NOT NULL,
        recipient_username VARCHAR(64) NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
        task_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
        reply_to_id INTEGER NULL,
        reply_preview JSONB NULL,
        reactions JSONB NOT NULL DEFAULT '{}'::jsonb,
        forwarded_from VARCHAR(64) NULL,
        edited_at TIMESTAMPTZ NULL,
        read_at TIMESTAMPTZ NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await this.dataSource.query(
      `ALTER TABLE dm_messages ADD COLUMN IF NOT EXISTS reply_to_id INTEGER NULL;`
    );
    await this.dataSource.query(
      `ALTER TABLE dm_messages ADD COLUMN IF NOT EXISTS reply_preview JSONB NULL;`
    );
    await this.dataSource.query(
      `ALTER TABLE dm_messages ADD COLUMN IF NOT EXISTS reactions JSONB NOT NULL DEFAULT '{}'::jsonb;`
    );
    await this.dataSource.query(
      `ALTER TABLE dm_messages ADD COLUMN IF NOT EXISTS forwarded_from VARCHAR(64) NULL;`
    );
    await this.dataSource.query(
      `ALTER TABLE dm_messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ NULL;`
    );
    await this.dataSource.query(`
      CREATE INDEX IF NOT EXISTS idx_dm_messages_pair
      ON dm_messages (sender_username, recipient_username, created_at);
    `);
  }

  private async resolveUser(username: string): Promise<UserEntity> {
    const clean = (username || "").trim();
    if (!clean) {
      throw new BadRequestException("Username is required");
    }
    const users = await this.userRepo.find({
      select: ["id", "username", "email", "avatar_url", "position", "department"],
    });
    const matched = users.find((u) => u.username.toLowerCase() === clean.toLowerCase());
    if (!matched) {
      throw new NotFoundException(`User '${clean}' not found`);
    }
    return matched;
  }

  async listConversations(currentUsername: string) {
    const me = await this.resolveUser(currentUsername);
    const allUsers = await this.userRepo.find({
      select: ["id", "username", "email", "avatar_url", "position", "department"],
      order: { username: "ASC" },
    });

    const myMessages = await this.dmRepo
      .createQueryBuilder("m")
      .where("m.sender_username = :me OR m.recipient_username = :me", { me: me.username })
      .orderBy("m.created_at", "DESC")
      .addOrderBy("m.id", "DESC")
      .getMany();

    const lastByPeer = new Map<string, DmMessageEntity>();
    const unreadByPeer = new Map<string, number>();

    for (const msg of myMessages) {
      const peer = msg.sender_username === me.username ? msg.recipient_username : msg.sender_username;
      if (!lastByPeer.has(peer)) {
        lastByPeer.set(peer, msg);
      }
      if (msg.recipient_username === me.username && !msg.read_at) {
        unreadByPeer.set(peer, (unreadByPeer.get(peer) || 0) + 1);
      }
    }

    const conversations = allUsers
      .filter((u) => u.username !== me.username)
      .map((u) => ({
        username: u.username,
        email: u.email,
        avatar_url: u.avatar_url,
        position: u.position,
        department: u.department,
        unread_count: unreadByPeer.get(u.username) || 0,
        last_message: lastByPeer.get(u.username) || null,
      }));

    conversations.sort((a, b) => {
      const ta = a.last_message ? new Date(a.last_message.created_at).getTime() : 0;
      const tb = b.last_message ? new Date(b.last_message.created_at).getTime() : 0;
      if (tb !== ta) return tb - ta;
      return a.username.localeCompare(b.username);
    });

    return conversations;
  }

  async getMessages(currentUsername: string, peerUsername: string, limit = 50) {
    const me = await this.resolveUser(currentUsername);
    const peer = await this.resolveUser(peerUsername);
    const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200));

    const rows = await this.dmRepo
      .createQueryBuilder("m")
      .where(
        "(m.sender_username = :me AND m.recipient_username = :peer) OR (m.sender_username = :peer AND m.recipient_username = :me)",
        { me: me.username, peer: peer.username }
      )
      .orderBy("m.created_at", "DESC")
      .addOrderBy("m.id", "DESC")
      .limit(safeLimit)
      .getMany();

    rows.reverse();
    return {
      peer: {
        username: peer.username,
        email: peer.email,
        avatar_url: peer.avatar_url,
        position: peer.position,
        department: peer.department,
      },
      messages: rows,
    };
  }

  async markRead(currentUsername: string, peerUsername: string) {
    const me = await this.resolveUser(currentUsername);
    const peer = await this.resolveUser(peerUsername);

    await this.dmRepo
      .createQueryBuilder()
      .update(DmMessageEntity)
      .set({ read_at: () => "NOW()" })
      .where("sender_username = :peer AND recipient_username = :me AND read_at IS NULL", {
        peer: peer.username,
        me: me.username,
      })
      .execute();

    this.gateway.emitRead(me.username, peer.username);
    return { ok: true };
  }

  private async resolveTaskRefs(taskIds: unknown, content = ""): Promise<DmTaskRef[]> {
    const explicitIds = Array.isArray(taskIds)
      ? taskIds.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0)
      : [];
    const inlineIds = extractTaskIdsFromText(content);
    const cleanIds = Array.from(new Set([...explicitIds, ...inlineIds])).slice(0, 5);
    if (cleanIds.length === 0) return [];

    try {
      const rows = await this.dataSource.query(
        `SELECT id, title, status, priority FROM board_tasks WHERE id = ANY($1) ORDER BY id ASC`,
        [cleanIds]
      );
      return rows.map((r: Record<string, unknown>) => ({
        id: Number(r.id),
        title: String(r.title || ""),
        status: String(r.status || "todo"),
        priority: String(r.priority || "medium"),
      }));
    } catch {
      return [];
    }
  }

  async sendMessage(
    senderUsername: string,
    recipientUsername: string,
    input: {
      content?: string;
      attachments?: unknown;
      task_ids?: unknown;
      reply_to_id?: unknown;
    }
  ) {
    const sender = await this.resolveUser(senderUsername);
    const recipient = await this.resolveUser(recipientUsername);
    if (sender.username === recipient.username) {
      throw new BadRequestException("Cannot send a direct message to yourself");
    }

    const content = (input.content || "").trim();
    const attachments = sanitizeAttachments(input.attachments);
    const task_refs = await this.resolveTaskRefs(input.task_ids, content);

    let reply_to_id: number | null = null;
    let reply_preview: DmReplyPreview | null = null;
    if (input.reply_to_id !== undefined && input.reply_to_id !== null) {
      const rid = Number(input.reply_to_id);
      if (!Number.isInteger(rid) || rid <= 0) {
        throw new BadRequestException("Invalid reply_to_id");
      }
      const target = await this.dmRepo.findOne({ where: { id: rid } });
      if (
        !target ||
        !(
          (target.sender_username === sender.username &&
            target.recipient_username === recipient.username) ||
          (target.sender_username === recipient.username &&
            target.recipient_username === sender.username)
        )
      ) {
        throw new BadRequestException("Reply target message not found in this conversation");
      }
      reply_to_id = target.id;
      reply_preview = {
        id: target.id,
        sender_username: target.sender_username,
        content: (target.content || "").slice(0, 120) || "Вложение",
      };
    }

    if (!content && attachments.length === 0 && task_refs.length === 0) {
      throw new BadRequestException("Message content, attachments, or task_ids is required");
    }

    const entity = this.dmRepo.create({
      sender_username: sender.username,
      recipient_username: recipient.username,
      content,
      attachments,
      task_refs,
      reply_to_id,
      reply_preview,
      reactions: {},
      forwarded_from: null,
      edited_at: null,
      read_at: null,
    });

    const saved = await this.dmRepo.save(entity);
    this.gateway.emitMessage(saved);
    return saved;
  }

  async editMessage(currentUsername: string, messageId: number, content: string) {
    const me = await this.resolveUser(currentUsername);
    const msg = await this.dmRepo.findOne({ where: { id: messageId } });
    if (!msg) {
      throw new NotFoundException(`Message #${messageId} not found`);
    }
    if (msg.sender_username !== me.username) {
      throw new ForbiddenException("You can only edit your own messages");
    }
    const clean = (content || "").trim();
    if (!clean && msg.attachments.length === 0 && msg.task_refs.length === 0) {
      throw new BadRequestException("Message content cannot be empty");
    }
    msg.content = clean;
    msg.task_refs = await this.resolveTaskRefs(
      msg.task_refs.map((t) => t.id),
      clean
    );
    msg.edited_at = new Date();
    const saved = await this.dmRepo.save(msg);
    this.gateway.emitUpdated(saved);
    return saved;
  }

  async deleteMessage(currentUsername: string, messageId: number) {
    const me = await this.resolveUser(currentUsername);
    const msg = await this.dmRepo.findOne({ where: { id: messageId } });
    if (!msg) {
      throw new NotFoundException(`Message #${messageId} not found`);
    }
    if (msg.sender_username !== me.username) {
      throw new ForbiddenException("You can only delete your own messages");
    }
    await this.dmRepo.delete({ id: msg.id });
    this.gateway.emitDeleted(msg);
    return { deleted: true, id: msg.id };
  }

  async toggleReaction(currentUsername: string, messageId: number, emoji: string) {
    const me = await this.resolveUser(currentUsername);
    const msg = await this.dmRepo.findOne({ where: { id: messageId } });
    if (!msg) {
      throw new NotFoundException(`Message #${messageId} not found`);
    }
    if (msg.sender_username !== me.username && msg.recipient_username !== me.username) {
      throw new ForbiddenException("Not a participant of this conversation");
    }
    const cleanEmoji = (emoji || "").trim();
    if (!cleanEmoji || cleanEmoji.length > 16) {
      throw new BadRequestException("Invalid reaction emoji");
    }
    const reactions = { ...(msg.reactions || {}) };
    const current = Array.isArray(reactions[cleanEmoji]) ? [...reactions[cleanEmoji]] : [];
    const idx = current.indexOf(me.username);
    if (idx >= 0) {
      current.splice(idx, 1);
    } else {
      current.push(me.username);
    }
    if (current.length === 0) {
      delete reactions[cleanEmoji];
    } else {
      reactions[cleanEmoji] = current;
    }
    msg.reactions = reactions;
    const saved = await this.dmRepo.save(msg);
    this.gateway.emitReaction(saved);
    return saved;
  }

  async forwardMessage(
    currentUsername: string,
    recipientUsername: string,
    messageId: number
  ) {
    const sender = await this.resolveUser(currentUsername);
    const recipient = await this.resolveUser(recipientUsername);
    if (sender.username === recipient.username) {
      throw new BadRequestException("Cannot forward a message to yourself");
    }
    const original = await this.dmRepo.findOne({ where: { id: messageId } });
    if (!original) {
      throw new NotFoundException(`Message #${messageId} not found`);
    }
    if (
      original.sender_username !== sender.username &&
      original.recipient_username !== sender.username
    ) {
      throw new ForbiddenException("You can only forward messages from your own conversations");
    }

    const entity = this.dmRepo.create({
      sender_username: sender.username,
      recipient_username: recipient.username,
      content: original.content,
      attachments: original.attachments || [],
      task_refs: original.task_refs || [],
      reply_to_id: null,
      reply_preview: null,
      reactions: {},
      forwarded_from: original.forwarded_from || original.sender_username,
      edited_at: null,
      read_at: null,
    });
    const saved = await this.dmRepo.save(entity);
    this.gateway.emitMessage(saved);
    return saved;
  }

  async listAttachments(currentUsername: string, peerUsername: string, limit = 20, offset = 0) {
    const me = await this.resolveUser(currentUsername);
    const peer = await this.resolveUser(peerUsername);

    const rows = await this.dmRepo
      .createQueryBuilder("m")
      .where(
        "((m.sender_username = :me AND m.recipient_username = :peer) OR (m.sender_username = :peer AND m.recipient_username = :me)) AND jsonb_array_length(m.attachments) > 0",
        { me: me.username, peer: peer.username }
      )
      .orderBy("m.created_at", "DESC")
      .addOrderBy("m.id", "DESC")
      .getMany();

    const all: Array<{
      url: string;
      contentType: string;
      sha256: string;
      message_id: number;
      sender_username: string;
      created_at: Date;
    }> = [];

    for (const msg of rows) {
      for (const att of msg.attachments || []) {
        all.push({
          url: att.url,
          contentType: att.contentType,
          sha256: att.sha256,
          message_id: msg.id,
          sender_username: msg.sender_username,
          created_at: msg.created_at,
        });
      }
    }

    const safeLimit = Math.max(1, Math.min(limit || 20, 100));
    const safeOffset = Math.max(0, offset || 0);
    const items = all.slice(safeOffset, safeOffset + safeLimit);
    return {
      total: all.length,
      has_more: safeOffset + items.length < all.length,
      items,
    };
  }

  async searchMessages(currentUsername: string, peerUsername: string, query: string) {
    const me = await this.resolveUser(currentUsername);
    const peer = await this.resolveUser(peerUsername);
    const q = (query || "").trim();
    if (!q) {
      return { total: 0, items: [] };
    }

    const rows = await this.dmRepo
      .createQueryBuilder("m")
      .where(
        "((m.sender_username = :me AND m.recipient_username = :peer) OR (m.sender_username = :peer AND m.recipient_username = :me)) AND m.content ILIKE :q",
        { me: me.username, peer: peer.username, q: `%${q}%` }
      )
      .orderBy("m.created_at", "DESC")
      .addOrderBy("m.id", "DESC")
      .limit(100)
      .getMany();

    return { total: rows.length, items: rows };
  }

  async getConversationInfo(currentUsername: string, peerUsername: string) {
    const me = await this.resolveUser(currentUsername);
    const peer = await this.resolveUser(peerUsername);

    const rows = await this.dmRepo
      .createQueryBuilder("m")
      .where(
        "(m.sender_username = :me AND m.recipient_username = :peer) OR (m.sender_username = :peer AND m.recipient_username = :me)",
        { me: me.username, peer: peer.username }
      )
      .orderBy("m.created_at", "ASC")
      .addOrderBy("m.id", "ASC")
      .getMany();

    let totalAttachments = 0;
    const taskIds = new Set<number>();
    const urls = new Set<string>();
    for (const msg of rows) {
      totalAttachments += (msg.attachments || []).length;
      for (const tr of msg.task_refs || []) {
        taskIds.add(tr.id);
      }
      for (const m of (msg.content || "").matchAll(/https?:\/\/[^\s)]+/gi)) {
        urls.add(m[0]);
      }
    }

    return {
      total_messages: rows.length,
      total_attachments: totalAttachments,
      total_links: taskIds.size + urls.size,
      first_message_at: rows[0]?.created_at ?? null,
      last_message_at: rows[rows.length - 1]?.created_at ?? null,
    };
  }

  async listLinks(currentUsername: string, peerUsername: string) {
    const me = await this.resolveUser(currentUsername);
    const peer = await this.resolveUser(peerUsername);

    const rows = await this.dmRepo
      .createQueryBuilder("m")
      .where(
        "(m.sender_username = :me AND m.recipient_username = :peer) OR (m.sender_username = :peer AND m.recipient_username = :me)",
        { me: me.username, peer: peer.username }
      )
      .orderBy("m.created_at", "DESC")
      .addOrderBy("m.id", "DESC")
      .getMany();

    const taskMap = new Map<
      number,
      {
        id: number;
        title: string;
        status: string;
        priority: string;
        message_id: number;
        sender_username: string;
        created_at: Date;
      }
    >();
    const urlMap = new Map<
      string,
      { url: string; message_id: number; sender_username: string; created_at: Date }
    >();

    for (const msg of rows) {
      for (const tr of msg.task_refs || []) {
        if (!taskMap.has(tr.id)) {
          taskMap.set(tr.id, {
            id: tr.id,
            title: tr.title,
            status: tr.status,
            priority: tr.priority,
            message_id: msg.id,
            sender_username: msg.sender_username,
            created_at: msg.created_at,
          });
        }
      }
      for (const m of (msg.content || "").matchAll(/https?:\/\/[^\s)]+/gi)) {
        const url = m[0];
        if (!urlMap.has(url)) {
          urlMap.set(url, {
            url,
            message_id: msg.id,
            sender_username: msg.sender_username,
            created_at: msg.created_at,
          });
        }
      }
    }

    const tasks = Array.from(taskMap.values());
    const urls = Array.from(urlMap.values());
    return { total: tasks.length + urls.length, tasks, urls };
  }
}
