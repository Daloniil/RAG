import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import amqp, { Channel, ChannelModel } from "amqplib";
import { DataSource, EntityManager } from "typeorm";

const EXCHANGE_NAME = "domain.events";

@Injectable()
export class AuthOutboxService implements OnModuleInit, OnModuleDestroy {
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
      `CREATE INDEX IF NOT EXISTS idx_auth_outbox_pending ON outbox_events(status, id) WHERE status = 'pending';`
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
      // retry next tick
    } finally {
      this.relaying = false;
    }
  }
}
