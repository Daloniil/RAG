import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { TasksService } from "./tasks.service";

@Controller()
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Get("users")
  listUsers() {
    return this.tasksService.listUsers();
  }

  @Get("tasks")
  listTasks(
    @Query("status") status?: string,
    @Query("priority") priority?: string,
    @Query("assignee_username") assigneeUsername?: string,
    @Query("search") search?: string,
    @Query("sort") sort?: string
  ) {
    return this.tasksService.listTasks({
      status: status || undefined,
      priority: priority || undefined,
      assignee_username: assigneeUsername || undefined,
      search: search || undefined,
      sort: sort || undefined,
    });
  }

  @Get("tasks/:id")
  getTask(@Param("id", ParseIntPipe) id: number) {
    return this.tasksService.getTaskDetails(id);
  }

  @Post("tasks")
  createTask(
    @Headers("x-username") usernameHeader: string | undefined,
    @Body()
    body: {
      title: string;
      description?: string;
      status?: string;
      priority?: string;
      assignee_username?: string | null;
      due_date?: string | null;
      attachments?: Array<{ url: string; contentType: string; sha256: string }>;
    }
  ) {
    return this.tasksService.createTask({
      ...body,
      creator_username: usernameHeader || "system",
    });
  }

  @Patch("tasks/:id")
  updateTask(
    @Param("id", ParseIntPipe) id: number,
    @Body()
    body: {
      title?: string;
      description?: string;
      status?: string;
      priority?: string;
      assignee_username?: string | null;
      due_date?: string | null;
      attachments?: Array<{ url: string; contentType: string; sha256: string }>;
    }
  ) {
    return this.tasksService.updateTask(id, body);
  }

  @Delete("tasks/:id")
  deleteTask(@Param("id", ParseIntPipe) id: number) {
    return this.tasksService.deleteTask(id);
  }

  @Post("tasks/:id/comments")
  addComment(
    @Headers("x-username") usernameHeader: string | undefined,
    @Param("id", ParseIntPipe) id: number,
    @Body()
    body: {
      content: string;
      attachments?: Array<{ url: string; contentType: string; sha256: string }>;
    }
  ) {
    return this.tasksService.addComment(
      id,
      usernameHeader || "system",
      body?.content || "",
      body?.attachments
    );
  }

  @Delete("tasks/:id/comments/:commentId")
  deleteComment(
    @Headers("x-username") usernameHeader: string | undefined,
    @Param("id", ParseIntPipe) id: number,
    @Param("commentId", ParseIntPipe) commentId: number
  ) {
    return this.tasksService.deleteComment(id, commentId, usernameHeader || "");
  }
}
