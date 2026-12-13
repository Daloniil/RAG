import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import amqp, { Channel, ChannelModel, ConsumeMessage } from "amqplib";
import { DataSource } from "typeorm";

const WRITE_BEHIND_QUEUE = "dm_write_behind_queue";
const READ_BEHIND_QUEUE = "dm_read_behind_queue";
const BATCH_SIZE = 50;
const FLUSH_INTERVAL_MS = 150;

export interface DmWritePayload {
  sender_id: number;
  recipient_id: number;
  sender_username: string;
  recipient_username: string;
  content: string;
  attachments: unknown[];
  task_refs: unknown[];
  reply_to_id: number | null;
  reply_preview: unknown | null;
  created_at: string;
}

interface BufferedItem<T> {
  payload: T;
  msg: ConsumeMessage;
}

/**
 * Write-Behind buffer and batch PostgreSQL writer for high-throughput DM writes and read receipts.
 */
@Injectable()
export class WriteBehindService implements OnModuleInit, OnModuleDestroy {
  private connection: ChannelModel | null = null;
  private channel: Channel | null = null;
  private connecting = false;
  private destroyed = false;

  private dmBuffer: Array<BufferedItem<DmWritePayload>> = [];
  private readBuffer: Array<BufferedItem<{ me_id: number; peer_id: number }>> = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private flushing = false;

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit(): Promise<void> {
    void this.connectWithRetry();
    this.flushTimer = setInterval(() => void this.flushAll(), FLUSH_INTERVAL_MS);
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
    if (this.flushTimer) clearInterval(this.flushTimer);
    await this.flushAll();
    await this.channel?.close().catch(() => {});
    await this.connection?.close().catch(() => {});
  }

  private async connectWithRetry(): Promise<void> {
    if (this.connecting || this.destroyed || this.channel) return;
    this.connecting = true;
    const url = process.env.RABBITMQ_URL || "amqp://guest:guest@lb:5672/";
    try {
      const conn = await amqp.connect(url);
      const ch = await conn.createChannel();
      await ch.assertQueue(WRITE_BEHIND_QUEUE, { durable: true });
      await ch.assertQueue(READ_BEHIND_QUEUE, { durable: true });
      await ch.prefetch(100);

      await ch.consume(WRITE_BEHIND_QUEUE, (msg) => {
        if (!msg) return;
        try {
          const payload = JSON.parse(msg.content.toString("utf8")) as DmWritePayload;
          this.dmBuffer.push({ payload, msg });
          if (this.dmBuffer.length >= BATCH_SIZE) {
            void this.flushDmBatch();
          }
        } catch {
          ch.nack(msg, false, false);
        }
      });

      await ch.consume(READ_BEHIND_QUEUE, (msg) => {
        if (!msg) return;
        try {
          const payload = JSON.parse(msg.content.toString("utf8")) as {
            me_id: number;
            peer_id: number;
          };
          this.readBuffer.push({ payload, msg });
          if (this.readBuffer.length >= BATCH_SIZE) {
            void this.flushReadBatch();
          }
        } catch {
          ch.nack(msg, false, false);
        }
      });

      conn.on("close", () => {
        this.connection = null;
        this.channel = null;
        if (!this.destroyed) {
          setTimeout(() => void this.connectWithRetry(), 5000);
        }
      });
      conn.on("error", () => {});
      this.connection = conn;
      this.channel = ch;
    } catch {
      if (!this.destroyed) {
        setTimeout(() => void this.connectWithRetry(), 5000);
      }
    } finally {
      this.connecting = false;
    }
  }

  enqueueDmWrite(payload: DmWritePayload): boolean {
    if (!this.channel) return false;
    try {
      this.channel.sendToQueue(
        WRITE_BEHIND_QUEUE,
        Buffer.from(JSON.stringify(payload)),
        { persistent: true, contentType: "application/json" }
      );
      return true;
    } catch {
      return false;
    }
  }

  enqueueReadMark(meId: number, peerId: number): boolean {
    if (!this.channel) return false;
    try {
      this.channel.sendToQueue(
        READ_BEHIND_QUEUE,
        Buffer.from(JSON.stringify({ me_id: meId, peer_id: peerId })),
        { persistent: false, contentType: "application/json" }
      );
      return true;
    } catch {
      return false;
    }
  }

  private async flushAll(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      await Promise.all([this.flushDmBatch(), this.flushReadBatch()]);
    } finally {
      this.flushing = false;
    }
  }

  private async flushDmBatch(): Promise<void> {
    if (!this.channel || this.dmBuffer.length === 0) return;
    const batch = this.dmBuffer.splice(0, BATCH_SIZE);
    try {
      const valuesSql: string[] = [];
      const params: unknown[] = [];
      let idx = 1;
      for (const item of batch) {
        const p = item.payload;
        valuesSql.push(
          `($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}::jsonb, $${idx++}::jsonb, $${idx++}, $${idx++}::jsonb, '{}'::jsonb, $${idx++}::timestamptz)`
        );
        params.push(
          p.sender_id,
          p.recipient_id,
          p.sender_username,
          p.recipient_username,
          p.content,
          JSON.stringify(p.attachments || []),
          JSON.stringify(p.task_refs || []),
          p.reply_to_id,
          p.reply_preview ? JSON.stringify(p.reply_preview) : null,
          p.created_at
        );
      }

      await this.dataSource.query(
        `INSERT INTO dm_messages
          (sender_id, recipient_id, sender_username, recipient_username, content, attachments, task_refs, reply_to_id, reply_preview, reactions, created_at)
         VALUES ${valuesSql.join(", ")}`,
        params
      );
      for (const item of batch) {
        this.channel.ack(item.msg);
      }
    } catch {
      for (const item of batch) {
        this.channel?.nack(item.msg, false, true);
      }
    }
  }

  private async flushReadBatch(): Promise<void> {
    if (!this.channel || this.readBuffer.length === 0) return;
    const batch = this.readBuffer.splice(0, BATCH_SIZE);
    const seen = new Set<string>();
    const uniquePairs: Array<{ me_id: number; peer_id: number }> = [];
    for (const item of batch) {
      const key = `${item.payload.me_id}:${item.payload.peer_id}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniquePairs.push(item.payload);
      }
    }
    try {
      if (uniquePairs.length > 0) {
        const pairConds = uniquePairs
          .map((_, i) => `(sender_id = $${i * 2 + 1} AND recipient_id = $${i * 2 + 2})`)
          .join(" OR ");
        const params = uniquePairs.flatMap((p) => [p.peer_id, p.me_id]);
        await this.dataSource.query(
          `UPDATE dm_messages SET read_at = NOW() WHERE read_at IS NULL AND (${pairConds})`,
          params
        );
      }
      for (const item of batch) {
        this.channel.ack(item.msg);
      }
    } catch {
      for (const item of batch) {
        this.channel?.nack(item.msg, false, true);
      }
    }
  }
}
