import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import Redis, { Cluster } from "ioredis";

@Injectable()
export class RedisService implements OnModuleDestroy, OnModuleInit {
  public client!: Redis | Cluster;
  public readClient!: Redis | Cluster;

  onModuleInit() {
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
      this.client = new Redis.Cluster(nodes, { scaleReads: "slave" });
      this.readClient = this.client;
      return;
    }

    const url = process.env.REDIS_URL || "redis://localhost:6379/0";
    const readUrl = process.env.REDIS_READ_URL || url;
    this.client = new Redis(url);
    this.readClient = readUrl === url ? this.client : new Redis(readUrl);
  }

  async onModuleDestroy() {
    if (this.readClient && this.readClient !== this.client) {
      await this.readClient.quit();
    }
    if (this.client) {
      await this.client.quit();
    }
  }
}
