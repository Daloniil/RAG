import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { DmController } from "./dm.controller";
import { DmGateway } from "./dm.gateway";
import { DmService } from "./dm.service";
import { DmMessageEntity } from "./entities/dm-message.entity";
import { UserEntity } from "./entities/user.entity";
import { EventsConsumer } from "./events.consumer";
import { HealthController } from "./health/health.controller";
import { WriteBehindService } from "./write-behind.service";
import { getTypeOrmPostgresConfig } from "./shared/config/database.config";
import { RequestLoggerMiddleware } from "./shared/middleware/request-logger.middleware";

@Module({
  imports: [
    TypeOrmModule.forRoot(getTypeOrmPostgresConfig([DmMessageEntity, UserEntity])),
    TypeOrmModule.forFeature([DmMessageEntity, UserEntity]),
  ],
  controllers: [HealthController, DmController],
  providers: [DmGateway, DmService, EventsConsumer, WriteBehindService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes("*");
  }
}
