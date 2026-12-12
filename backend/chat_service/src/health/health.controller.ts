import { Controller, Get } from "@nestjs/common";
import { RedisService } from "../redis.service";

@Controller("health")
export class HealthController {
  constructor(private readonly redisService: RedisService) {}

  @Get()
  async check() {
    const pong = await this.redisService.client.ping();
    return {
      status: "ok",
      service: "chat-service-nestjs",
      redis: pong === "PONG" ? "connected" : "error",
    };
  }
}
