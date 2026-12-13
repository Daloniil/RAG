import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import Redis, { Cluster } from "ioredis";
import { L1Cache } from "./shared/cache/l1-cache";
import { DataSource, In, Repository } from "typeorm";
import { BoardTaskCommentEntity } from "./entities/board-task-comment.entity";
import { BoardTaskEntity, TaskAttachment } from "./entities/board-task.entity";
import { UserEntity } from "./entities/user.entity";
import { EventsPublisher } from "./events.publisher";
import { TasksGateway } from "./tasks.gateway";

const VALID_STATUSES = new Set(["todo", "in_progress", "review", "done"]);
const VALID_PRIORITIES = new Set(["low", "medium", "high"]);
const MAX_TASK_ATTACHMENTS = 5;
const MAX_COMMENT_ATTACHMENTS = 2;

function sanitizeAttachments(raw: unknown, maxCount: number, label: string): TaskAttachment[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new BadRequestException(`${label} attachments must be an array`);
  }
  if (raw.length > maxCount) {
    throw new BadRequestException(`Maximum ${maxCount} photos allowed per ${label}`);
  }
  const clean: TaskAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const url = typeof obj.url === "string" ? obj.url.trim() : "";
    const contentType = typeof obj.contentType === "string" ? obj.contentType.trim() : "image/jpeg";
    const sha256 = typeof obj.sha256 === "string" ? obj.sha256.trim() : "";
    if (!url.startsWith("/media/")) {
      throw new BadRequestException("Invalid attachment URL");
    }
    clean.push({ url, contentType, sha256 });
  }
  return clean;
}

@Injectable()
export class TasksService implements OnModuleInit {
  constructor(
    @InjectRepository(BoardTaskEntity)
    private readonly taskRepo: Repository<BoardTaskEntity>,
    @InjectRepository(BoardTaskCommentEntity)
    private readonly commentRepo: Repository<BoardTaskCommentEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    private readonly dataSource: DataSource,
    private readonly gateway: TasksGateway,
    private readonly eventsPublisher: EventsPublisher
  ) {}

  async onModuleInit() {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        username VARCHAR(64) UNIQUE NOT NULL,
        email VARCHAR(255) NOT NULL DEFAULT '',
        avatar_url TEXT NULL,
        position VARCHAR(120) NULL,
        department VARCHAR(120) NULL,
        bio TEXT NULL
      );
    `);
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS board_tasks (
        id SERIAL PRIMARY KEY,
        title VARCHAR(200) NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        status VARCHAR(32) NOT NULL DEFAULT 'todo',
        priority VARCHAR(16) NOT NULL DEFAULT 'medium',
        creator_username VARCHAR(64) NOT NULL DEFAULT 'system',
        assignee_username VARCHAR(64) NULL,
        due_date VARCHAR(32) NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS board_task_comments (
        id SERIAL PRIMARY KEY,
        task_id INTEGER NOT NULL REFERENCES board_tasks(id) ON DELETE CASCADE,
        author_username VARCHAR(64) NOT NULL,
        content TEXT NOT NULL,
        mentions JSONB NOT NULL DEFAULT '[]'::jsonb,
        attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await this.dataSource.query(
      `ALTER TABLE board_tasks ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb;`
    );
    await this.dataSource.query(
      `ALTER TABLE board_task_comments ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb;`
    );
    this.initRedis();
  }

  private redisWrite: Redis | Cluster | null = null;
  private redisRead: Redis | Cluster | null = null;
  private readonly l1Cache = new L1Cache(5000, 1000);

  private initRedis() {
    const clusterRaw = (process.env.REDIS_CLUSTER_NODES || "").trim();
    if (clusterRaw) {
      const nodes = clusterRaw
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean)
        .map((item) => {
          const [host, portStr] = item.split(":");
          return { host, port: Number(portStr || 6379) };
        });
      this.redisWrite = new Redis.Cluster(nodes, {
        scaleReads: "slave",
        redisOptions: { maxRetriesPerRequest: 1 },
      });
      this.redisRead = this.redisWrite;
      this.redisWrite.on("error", () => {});
      return;
    }

    const url = process.env.REDIS_URL;
    if (!url) return;
    const readUrl = process.env.REDIS_READ_URL || url;
    this.redisWrite = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1 });
    this.redisRead =
      readUrl === url
        ? this.redisWrite
        : new Redis(readUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
    this.redisWrite.on("error", () => {});
    this.redisRead.on("error", () => {});
  }

  private async invalidateTaskCache() {
    this.l1Cache.del("cache:tasks:list:default");
    if (!this.redisWrite) return;
    try {
      await this.redisWrite.del("cache:tasks:list:default");
    } catch {
      // fail open
    }
  }

  async listUsers() {
    const l1 = this.l1Cache.get("cache:users:list");
    if (l1) return JSON.parse(l1);
    if (this.redisRead) {
      try {
        const cached = await this.redisRead.get("cache:users:list");
        if (cached) {
          this.l1Cache.set("cache:users:list", cached, 5000);
          return JSON.parse(cached);
        }
      } catch {}
    }
    const users = await this.userRepo.find({
      select: ["id", "username", "email", "avatar_url", "position"],
      order: { username: "ASC" },
    });
    const serialized = JSON.stringify(users);
    this.l1Cache.set("cache:users:list", serialized, 5000);
    if (this.redisWrite) {
      this.redisWrite.set("cache:users:list", serialized, "EX", 30).catch(() => {});
    }
    return users;
  }

  private async assertUserExists(username: string): Promise<void> {
    const exists = await this.userRepo.exist({ where: { username } });
    if (!exists) {
      throw new BadRequestException(`User '${username}' does not exist`);
    }
  }

  async listTasks(filters?: {
    status?: string;
    priority?: string;
    assignee_username?: string;
    search?: string;
    sort?: string;
  }) {
    const isDefaultQuery =
      !filters?.status &&
      (!filters?.priority || filters.priority === "all") &&
      (!filters?.assignee_username || filters.assignee_username === "all") &&
      (!filters?.search || !filters.search.trim()) &&
      (!filters?.sort || filters.sort === "newest");

    if (isDefaultQuery) {
      const l1 = this.l1Cache.get("cache:tasks:list:default");
      if (l1) return JSON.parse(l1);
      if (this.redisRead) {
        try {
          const cached = await this.redisRead.get("cache:tasks:list:default");
          if (cached) {
            this.l1Cache.set("cache:tasks:list:default", cached, 3000);
            return JSON.parse(cached);
          }
        } catch {}
      }
    }

    const qb = this.taskRepo
      .createQueryBuilder("t")
      .loadRelationCountAndMap("t.comments_count", "t.comments");

    if (filters?.status) {
      if (!VALID_STATUSES.has(filters.status)) {
        throw new BadRequestException(`Invalid status: ${filters.status}`);
      }
      qb.andWhere("t.status = :status", { status: filters.status });
    }

    if (filters?.priority && filters.priority !== "all") {
      if (!VALID_PRIORITIES.has(filters.priority)) {
        throw new BadRequestException(`Invalid priority: ${filters.priority}`);
      }
      qb.andWhere("t.priority = :priority", { priority: filters.priority });
    }

    if (filters?.assignee_username && filters.assignee_username !== "all") {
      if (filters.assignee_username === "unassigned") {
        qb.andWhere("t.assignee_username IS NULL");
      } else {
        qb.andWhere("t.assignee_username = :assignee", { assignee: filters.assignee_username });
      }
    }

    if (filters?.search && filters.search.trim()) {
      const normalized = filters.search.trim().replace(/^#/, "");
      qb.andWhere(
        "(CAST(t.id AS TEXT) ILIKE :search OR t.title ILIKE :search OR t.description ILIKE :search)",
        { search: `%${normalized}%` }
      );
    }

    switch (filters?.sort) {
      case "oldest":
        qb.orderBy("t.created_at", "ASC").addOrderBy("t.id", "ASC");
        break;
      case "priority_desc":
        qb.addSelect(
          "CASE t.priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END",
          "priority_weight"
        )
          .orderBy("priority_weight", "DESC")
          .addOrderBy("t.id", "DESC");
        break;
      case "priority_asc":
        qb.addSelect(
          "CASE t.priority WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END",
          "priority_weight"
        )
          .orderBy("priority_weight", "ASC")
          .addOrderBy("t.id", "DESC");
        break;
      case "updated":
        qb.orderBy("t.updated_at", "DESC").addOrderBy("t.id", "DESC");
        break;
      case "comments":
        qb.addSelect(
          "(SELECT COUNT(*) FROM board_task_comments c WHERE c.task_id = t.id)",
          "comments_sort_count"
        )
          .orderBy("comments_sort_count", "DESC")
          .addOrderBy("t.id", "DESC");
        break;
      case "newest":
      default:
        qb.orderBy("t.created_at", "DESC").addOrderBy("t.id", "DESC");
        break;
    }

    const rows = await qb.getMany();
    if (isDefaultQuery) {
      const serialized = JSON.stringify(rows);
      this.l1Cache.set("cache:tasks:list:default", serialized, 3000);
      if (this.redisWrite) {
        this.redisWrite.set("cache:tasks:list:default", serialized, "EX", 15).catch(() => {});
      }
    }
    return rows;
  }

  async getTaskDetails(taskId: number) {
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) {
      throw new NotFoundException(`Task #${taskId} not found`);
    }
    const comments = await this.commentRepo.find({
      where: { task_id: taskId },
      order: { id: "ASC" },
    });
    return {
      ...task,
      comments_count: comments.length,
      comments,
    };
  }

  async createTask(input: {
    title: string;
    description?: string;
    status?: string;
    priority?: string;
    creator_username?: string;
    assignee_username?: string | null;
    due_date?: string | null;
    attachments?: TaskAttachment[];
  }) {
    const title = (input.title || "").trim();
    if (title.length < 2) {
      throw new BadRequestException("Task title must be at least 2 characters");
    }
    const status = input.status || "todo";
    if (!VALID_STATUSES.has(status)) {
      throw new BadRequestException("status must be one of: todo, in_progress, review, done");
    }
    const priority = input.priority || "medium";
    if (!VALID_PRIORITIES.has(priority)) {
      throw new BadRequestException("priority must be one of: low, medium, high");
    }

    if (input.assignee_username) {
      await this.assertUserExists(input.assignee_username);
    }

    const attachments = sanitizeAttachments(input.attachments, MAX_TASK_ATTACHMENTS, "task");

    const entity = this.taskRepo.create({
      title,
      description: (input.description || "").trim(),
      status,
      priority,
      creator_username: input.creator_username || "system",
      assignee_username: input.assignee_username || null,
      due_date: input.due_date || null,
      attachments,
    });

    const saved = await this.dataSource.transaction(async (manager) => {
      const txSaved = await manager.save(BoardTaskEntity, entity);
      if (txSaved.assignee_username && txSaved.assignee_username !== txSaved.creator_username) {
        await this.eventsPublisher.enqueueOutbox(manager, "task.assigned", {
          target_username: txSaved.assignee_username,
          actor_username: txSaved.creator_username,
          task_id: txSaved.id,
          task_title: txSaved.title,
        });
      }
      return txSaved;
    });
    const created = { ...saved, comments_count: 0 };
    await this.invalidateTaskCache();
    this.gateway.emitTaskCreated(created);
    return created;
  }

  async updateTask(
    taskId: number,
    input: {
      title?: string;
      description?: string;
      status?: string;
      priority?: string;
      assignee_username?: string | null;
      due_date?: string | null;
      attachments?: TaskAttachment[];
    }
  ) {
    const existing = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!existing) {
      throw new NotFoundException(`Task #${taskId} not found`);
    }

    if (input.title !== undefined) {
      const nextTitle = input.title.trim();
      if (nextTitle.length < 2) {
        throw new BadRequestException("Task title must be at least 2 characters");
      }
      existing.title = nextTitle;
    }
    if (input.description !== undefined) {
      existing.description = input.description.trim();
    }
    if (input.status !== undefined) {
      if (!VALID_STATUSES.has(input.status)) {
        throw new BadRequestException("status must be one of: todo, in_progress, review, done");
      }
      existing.status = input.status;
    }
    if (input.priority !== undefined) {
      if (!VALID_PRIORITIES.has(input.priority)) {
        throw new BadRequestException("priority must be one of: low, medium, high");
      }
      existing.priority = input.priority;
    }
    if (input.assignee_username !== undefined) {
      if (input.assignee_username === null || input.assignee_username === "") {
        existing.assignee_username = null;
      } else {
        await this.assertUserExists(input.assignee_username);
        existing.assignee_username = input.assignee_username;
      }
    }
    if (input.due_date !== undefined) {
      existing.due_date = input.due_date;
    }
    if (input.attachments !== undefined) {
      existing.attachments = sanitizeAttachments(input.attachments, MAX_TASK_ATTACHMENTS, "task");
    }

    const saved = await this.taskRepo.save(existing);
    const commentsCount = await this.commentRepo.count({ where: { task_id: taskId } });

    const updated = { ...saved, comments_count: commentsCount };
    await this.invalidateTaskCache();
    this.gateway.emitTaskUpdated(updated);
    return updated;
  }

  async deleteTask(taskId: number): Promise<{ deleted: boolean; id: number }> {
    const res = await this.taskRepo.delete({ id: taskId });
    if (!res.affected) {
      throw new NotFoundException(`Task #${taskId} not found`);
    }
    await this.invalidateTaskCache();
    this.gateway.emitTaskDeleted(taskId);
    return { deleted: true, id: taskId };
  }

  async addComment(
    taskId: number,
    authorUsername: string,
    content: string,
    rawAttachments?: TaskAttachment[]
  ) {
    const trimmed = (content || "").trim();
    const attachments = sanitizeAttachments(rawAttachments, MAX_COMMENT_ATTACHMENTS, "comment");
    if (!trimmed && attachments.length === 0) {
      throw new BadRequestException("Comment cannot be empty");
    }
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) {
      throw new NotFoundException(`Task #${taskId} not found`);
    }

    const rawMentions = Array.from(trimmed.matchAll(/@([a-zA-Z0-9_-]+)/g)).map((m) => m[1]);
    const uniqueMentions = Array.from(new Set(rawMentions));
    let validMentions: string[] = [];
    if (uniqueMentions.length > 0) {
      const users = await this.userRepo.find({
        select: ["username"],
        where: { username: In(uniqueMentions) },
      });
      validMentions = users.map((u) => u.username);
    }

    const commentEntity = this.commentRepo.create({
      task_id: taskId,
      author_username: authorUsername || "system",
      content: trimmed,
      mentions: validMentions,
      attachments,
    });
    const comment = await this.dataSource.transaction(async (manager) => {
      const savedComment = await manager.save(BoardTaskCommentEntity, commentEntity);
      await manager.update(BoardTaskEntity, { id: taskId }, { updated_at: new Date() });
      for (const targetUsername of validMentions) {
        if (targetUsername !== authorUsername) {
          await this.eventsPublisher.enqueueOutbox(manager, "task.mention", {
            target_username: targetUsername,
            actor_username: authorUsername || "system",
            task_id: taskId,
            task_title: task.title,
            snippet: trimmed.slice(0, 140),
          });
        }
      }
      return savedComment;
    });

    await this.invalidateTaskCache();
    this.gateway.emitCommentAdded({ task_id: taskId, comment });
    const refreshed = await this.getTaskDetails(taskId);
    this.gateway.emitTaskUpdated(refreshed);

    return comment;
  }

  async deleteComment(
    taskId: number,
    commentId: number,
    authorUsername: string
  ): Promise<{ deleted: boolean; id: number; task_id: number }> {
    const actor = (authorUsername || "").trim();
    if (!actor) {
      throw new BadRequestException("Missing X-Username header");
    }

    const comment = await this.commentRepo.findOne({
      where: { id: commentId, task_id: taskId },
    });
    if (!comment) {
      throw new NotFoundException(`Comment #${commentId} not found`);
    }
    if (comment.author_username !== actor) {
      throw new ForbiddenException("You can only delete your own comments");
    }

    await this.commentRepo.delete({ id: commentId });

    await this.invalidateTaskCache();
    this.gateway.emitCommentDeleted({ task_id: taskId, comment_id: commentId });
    const refreshed = await this.getTaskDetails(taskId);
    this.gateway.emitTaskUpdated(refreshed);

    return { deleted: true, id: commentId, task_id: taskId };
  }
}
