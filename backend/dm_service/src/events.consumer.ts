import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import amqp, { Channel, ChannelModel, ConsumeMessage } from "amqplib";
import { DataSource } from "typeorm";
import { DmGateway } from "./dm.gateway";

const EXCHANGE_NAME = "domain.events";
const QUEUE_NAME = "dm_notifications_queue";

@Injectable()
export class EventsConsumer implements OnModuleInit, OnModuleDestroy {
  private connection: ChannelModel | null = null;
  private channel: Channel | null = null;
  private connecting = false;
  private destroyed = false;

  constructor(
    private readonly dmGateway: DmGateway,
    private readonly dataSource: DataSource
  ) {}

  async onModuleInit(): Promise<void> {
    void this.connectWithRetry();
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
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
      await ch.assertQueue(QUEUE_NAME, { durable: true });
      await ch.bindQueue(QUEUE_NAME, EXCHANGE_NAME, "task.mention");
      await ch.bindQueue(QUEUE_NAME, EXCHANGE_NAME, "task.assigned");
      await ch.bindQueue(QUEUE_NAME, EXCHANGE_NAME, "user.created");
      await ch.bindQueue(QUEUE_NAME, EXCHANGE_NAME, "user.updated");
      await ch.bindQueue(QUEUE_NAME, EXCHANGE_NAME, "user.deleted");
      await ch.prefetch(20);

      await ch.consume(QUEUE_NAME, async (msg: ConsumeMessage | null) => {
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
          } else if (typeof data.target_username === "string" && data.target_username) {
            this.dmGateway.emitNotification(data.target_username, data);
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
}
