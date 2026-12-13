import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { BoardTaskCommentEntity } from "./entities/board-task-comment.entity";
import { BoardTaskEntity } from "./entities/board-task.entity";
import { UserEntity } from "./entities/user.entity";
import { EventsPublisher } from "./events.publisher";
import { HealthController } from "./health/health.controller";
import { getTypeOrmPostgresConfig } from "./shared/config/database.config";
import { RequestLoggerMiddleware } from "./shared/middleware/request-logger.middleware";
import { TasksController } from "./tasks.controller";
import { TasksGateway } from "./tasks.gateway";
import { TasksService } from "./tasks.service";

@Module({
  imports: [
    TypeOrmModule.forRoot(
      getTypeOrmPostgresConfig([BoardTaskEntity, BoardTaskCommentEntity, UserEntity])
    ),
    TypeOrmModule.forFeature([BoardTaskEntity, BoardTaskCommentEntity, UserEntity]),
  ],
  controllers: [HealthController, TasksController],
  providers: [TasksGateway, TasksService, EventsPublisher],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).forRoutes("*");
  }
}
