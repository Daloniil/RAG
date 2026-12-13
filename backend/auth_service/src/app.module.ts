import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthController } from "./auth.controller";
import { AuthOutboxService } from "./auth.outbox";
import { AuthService } from "./auth.service";
import { AuthUserEntity } from "./entities/auth-user.entity";
import { HealthController } from "./health/health.controller";
import { getTypeOrmPostgresConfig } from "./shared/config/database.config";
import { RequestLoggerMiddleware } from "./shared/middleware/request-logger.middleware";

@Module({
  imports: [
    TypeOrmModule.forRoot(getTypeOrmPostgresConfig([AuthUserEntity])),
    TypeOrmModule.forFeature([AuthUserEntity]),
  ],
  controllers: [HealthController, AuthController],
  providers: [AuthService, AuthOutboxService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes("*");
  }
}
