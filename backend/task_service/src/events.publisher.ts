import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import amqp, { Channel, ChannelModel } from "amqplib";
import { DataSource, EntityManager } from "typeorm";

const EXCHANGE_NAME = "domain.events";

@Injectable()
export class EventsPublisher implements OnModuleInit, OnModuleDestroy {
  private connection: ChannelModel | null = null;
  private channel: Channel | null = null;
  private connecting = false;
  private destroyed = false;
  private relayTimer: NodeJS.Timeout | null = null;
  private relaying = false;

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit(): Promise<void> {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS outbox_events (
        id BIGSERIAL PRIMARY KEY,
        routing_key VARCHAR(128) NOT NULL,
        payload JSONB NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'pending',
        attempts INT NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        processed_at TIMESTAMPTZ
      );
    `);
    await this.dataSource.query(
      `CREATE INDEX IF NOT EXISTS idx_outbox_pending ON outbox_events(status, id) WHERE status = 'pending';`
    );
    void this.connectWithRetry();
    this.relayTimer = setInterval(() => void this.flushOutbox(), 250);
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
    if (this.relayTimer) clearInterval(this.relayTimer);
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
      await ch.assertExchange(EXCHANGE_NAME, "topic", { durable: true });
      await ch.assertQueue("task_user_sync_queue", { durable: true });
      await ch.bindQueue("task_user_sync_queue", EXCHANGE_NAME, "user.created");
      await ch.bindQueue("task_user_sync_queue", EXCHANGE_NAME, "user.updated");
      await ch.bindQueue("task_user_sync_queue", EXCHANGE_NAME, "user.deleted");
      await ch.consume("task_user_sync_queue", async (msg) => {
        if (!msg) return;
        try {
          const data = JSON.parse(msg.content.toString("utf8")) as Record<string, unknown>;
          const eventName = String(data.event || msg.fields.routingKey || "");
          if (eventName === "user.created" || eventName === "user.updated") {
            const uid = Number(data.id);
            const username = String(data.username || "").trim();
            if (uid > 0 && username) {
              await this.dataSource.query(
                `INSERT INTO users (id, username, email, avatar_url, position, department, bio)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)
                 ON CONFLICT (id) DO UPDATE SET
                   username = EXCLUDED.username,
                   email = EXCLUDED.email,
                   avatar_url = COALESCE(EXCLUDED.avatar_url, users.avatar_url),
                   position = COALESCE(EXCLUDED.position, users.position),
                   department = COALESCE(EXCLUDED.department, users.department),
                   bio = COALESCE(EXCLUDED.bio, users.bio)`,
                [
                  uid,
                  username,
                  String(data.email || ""),
                  data.avatar_url ? String(data.avatar_url) : null,
                  data.position ? String(data.position) : null,
                  data.department ? String(data.department) : null,
                  data.bio ? String(data.bio) : null,
                ]
              );
            }
          } else if (eventName === "user.deleted") {
            const uid = Number(data.id);
            if (uid > 0) {
              await this.dataSource.query(`DELETE FROM users WHERE id = $1`, [uid]);
            }
          }
          ch.ack(msg);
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

  /**
   * Inserts an event into outbox_events within the caller's DB transaction.
   */
  async enqueueOutbox(
    manager: EntityManager,
    routingKey: string,
    payload: Record<string, unknown>
  ): Promise<void> {
    await manager.query(
      `INSERT INTO outbox_events (routing_key, payload, status) VALUES ($1, $2::jsonb, 'pending')`,
      [routingKey, JSON.stringify({ event: routingKey, ...payload, ts: Date.now() })]
    );
  }

  private async flushOutbox(): Promise<void> {
    if (this.relaying || this.destroyed || !this.channel) return;
    this.relaying = true;
    try {
      await this.dataSource.transaction(async (manager) => {
        const rows = (await manager.query(
          `SELECT id, routing_key, payload
           FROM outbox_events
           WHERE status = 'pending'
           ORDER BY id ASC
           LIMIT 50
           FOR UPDATE SKIP LOCKED`
        )) as Array<{ id: string; routing_key: string; payload: Record<string, unknown> }>;

        if (rows.length === 0) return;

        const processedIds: string[] = [];
        for (const row of rows) {
          try {
            const body = Buffer.from(JSON.stringify(row.payload));
            this.channel!.publish(EXCHANGE_NAME, row.routing_key, body, {
              persistent: true,
              contentType: "application/json",
            });
            processedIds.push(row.id);
          } catch {
            await manager.query(
              `UPDATE outbox_events SET attempts = attempts + 1 WHERE id = $1`,
              [row.id]
            );
          }
        }

        if (processedIds.length > 0) {
          await manager.query(
            `UPDATE outbox_events
             SET status = 'processed', processed_at = NOW()
             WHERE id = ANY($1::bigint[])`,
            [processedIds]
          );
        }
      });
    } catch {
      // Relay retries on next tick
    } finally {
      this.relaying = false;
    }
  }

  publish(routingKey: string, payload: Record<string, unknown>): void {
    if (!this.channel) return;
    try {
      const body = Buffer.from(JSON.stringify({ event: routingKey, ...payload, ts: Date.now() }));
      this.channel.publish(EXCHANGE_NAME, routingKey, body, {
        persistent: false,
        contentType: "application/json",
      });
    } catch {
      // Non-blocking best-effort domain event publish
    }
  }
}
