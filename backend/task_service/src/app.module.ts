import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { BoardTaskCommentEntity } from "./entities/board-task-comment.entity";
import { BoardTaskEntity } from "./entities/board-task.entity";
import { UserEntity } from "./entities/user.entity";
import { HealthController } from "./health/health.controller";
import { getPostgresUrl } from "./shared/config/database.config";
import { RequestLoggerMiddleware } from "./shared/middleware/request-logger.middleware";
import { TasksController } from "./tasks.controller";
import { TasksGateway } from "./tasks.gateway";
import { TasksService } from "./tasks.service";

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: "postgres",
      url: getPostgresUrl(),
      entities: [BoardTaskEntity, BoardTaskCommentEntity, UserEntity],
      synchronize: false,
    }),
    TypeOrmModule.forFeature([BoardTaskEntity, BoardTaskCommentEntity, UserEntity]),
  ],
  controllers: [HealthController, TasksController],
  providers: [TasksGateway, TasksService],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes("*");
  }
}
