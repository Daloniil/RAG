import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { DmController } from "./dm.controller";
import { DmGateway } from "./dm.gateway";
import { DmService } from "./dm.service";
import { DmMessageEntity } from "./entities/dm-message.entity";
import { UserEntity } from "./entities/user.entity";
import { HealthController } from "./health/health.controller";
import { getPostgresUrl } from "./shared/config/database.config";
import { RequestLoggerMiddleware } from "./shared/middleware/request-logger.middleware";

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: "postgres",
      url: getPostgresUrl(),
      entities: [DmMessageEntity, UserEntity],
      synchronize: false,
    }),
    TypeOrmModule.forFeature([DmMessageEntity, UserEntity]),
  ],
  controllers: [HealthController, DmController],
  providers: [DmGateway, DmService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes("*");
  }
}
