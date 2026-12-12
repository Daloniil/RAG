import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { UserEntity } from "./entities/user.entity";
import { HealthController } from "./health/health.controller";
import { ProfileController } from "./profile.controller";
import { ProfileService } from "./profile.service";
import { S3Service } from "./s3.service";
import { getPostgresUrl } from "./shared/config/database.config";
import { RequestLoggerMiddleware } from "./shared/middleware/request-logger.middleware";

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: "postgres",
      url: getPostgresUrl(),
      entities: [UserEntity],
      synchronize: false,
    }),
    TypeOrmModule.forFeature([UserEntity]),
  ],
  controllers: [HealthController, ProfileController],
  providers: [S3Service, ProfileService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes("*");
  }
}
