import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { RedisIoAdapter } from "./redis-io.adapter";
import { AllExceptionsFilter } from "./shared/filters/http-exception.filter";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { cors: true });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  const redisIoAdapter = new RedisIoAdapter(app);
  try {
    await redisIoAdapter.connectToRedis();
    app.useWebSocketAdapter(redisIoAdapter);
    console.log("task_service Socket.IO Redis adapter connected");
  } catch (err) {
    console.warn("task_service Socket.IO Redis adapter unavailable, using in-memory:", err);
  }

  const port = Number(process.env.PORT || 3002);
  await app.listen(port, "0.0.0.0");
  console.log(`NestJS TaskService listening on http://0.0.0.0:${port}`);
}

bootstrap();
