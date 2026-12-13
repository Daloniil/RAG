import { INestApplicationContext } from "@nestjs/common";
import { IoAdapter } from "@nestjs/platform-socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import Redis, { Cluster } from "ioredis";
import { ServerOptions } from "socket.io";

/**
 * Socket.IO adapter backed by Redis Cluster (or single Redis) Pub/Sub.
 */
export class RedisIoAdapter extends IoAdapter {
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;
  private pubClient: Redis | Cluster | null = null;
  private subClient: Redis | Cluster | null = null;

  constructor(app: INestApplicationContext) {
    super(app);
  }

  async connectToRedis(): Promise<void> {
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
      this.pubClient = new Redis.Cluster(nodes, {
        redisOptions: { maxRetriesPerRequest: null },
      });
      this.subClient = this.pubClient.duplicate();
    } else {
      const redisUrl = process.env.REDIS_URL || "redis://redis:6379/0";
      this.pubClient = new Redis(redisUrl, { maxRetriesPerRequest: null });
      this.subClient = this.pubClient.duplicate();
    }

    await Promise.all([
      new Promise<void>((resolve, reject) => {
        this.pubClient!.once("ready", resolve);
        this.pubClient!.once("error", reject);
      }),
      new Promise<void>((resolve, reject) => {
        this.subClient!.once("ready", resolve);
        this.subClient!.once("error", reject);
      }),
    ]);
    this.adapterConstructor = createAdapter(this.pubClient, this.subClient);
  }

  createIOServer(port: number, options?: ServerOptions): unknown {
    const server = super.createIOServer(port, options);
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }
}
