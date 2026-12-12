import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { ChatsController } from "./chats.controller";
import { ChatsService } from "./chats.service";
import { HealthController } from "./health/health.controller";
import { RedisService } from "./redis.service";
import { RequestLoggerMiddleware } from "./shared/middleware/request-logger.middleware";

@Module({
  controllers: [HealthController, ChatsController],
  providers: [RedisService, ChatsService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes("*");
  }
}
