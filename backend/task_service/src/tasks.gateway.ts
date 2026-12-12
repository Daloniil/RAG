import { WebSocketGateway, WebSocketServer } from "@nestjs/websockets";
import { Server } from "socket.io";

@WebSocketGateway({
  cors: { origin: "*" },
  path: "/socket.io",
})
export class TasksGateway {
  @WebSocketServer()
  server!: Server;

  emitTaskCreated(task: unknown) {
    this.server?.emit("task:created", task);
  }

  emitTaskUpdated(task: unknown) {
    this.server?.emit("task:updated", task);
  }

  emitTaskDeleted(taskId: number) {
    this.server?.emit("task:deleted", { id: taskId });
  }

  emitCommentAdded(payload: { task_id: number; comment: unknown }) {
    this.server?.emit("task:comment_added", payload);
  }

  emitCommentDeleted(payload: { task_id: number; comment_id: number }) {
    this.server?.emit("task:comment_deleted", payload);
  }
}
