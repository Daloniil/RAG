import {
  BadRequestException,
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
import { DmService } from "./dm.service";

function requireUsername(header?: string): string {
  const clean = (header || "").trim();
  if (!clean) {
    throw new BadRequestException("Missing X-Username header");
  }
  return clean;
}

function parseOptionalUserId(header?: string): number | undefined {
  if (!header) return undefined;
  const n = Number(header);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

@Controller("dm")
export class DmController {
  constructor(private readonly dmService: DmService) {}

  @Get("conversations")
  listConversations(
    @Headers("x-username") username?: string,
    @Headers("x-user-id") userId?: string
  ) {
    return this.dmService.listConversations(
      requireUsername(username),
      parseOptionalUserId(userId)
    );
  }

  @Get("messages/:peerUsername/attachments")
  listAttachments(
    @Param("peerUsername") peerUsername: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
    @Headers("x-username") username?: string
  ) {
    return this.dmService.listAttachments(
      requireUsername(username),
      peerUsername,
      limit ? Number(limit) : 20,
      offset ? Number(offset) : 0
    );
  }

  @Get("messages/:peerUsername/search")
  searchMessages(
    @Param("peerUsername") peerUsername: string,
    @Query("q") q?: string,
    @Headers("x-username") username?: string
  ) {
    return this.dmService.searchMessages(requireUsername(username), peerUsername, q || "");
  }

  @Get("messages/:peerUsername/info")
  getConversationInfo(
    @Param("peerUsername") peerUsername: string,
    @Headers("x-username") username?: string
  ) {
    return this.dmService.getConversationInfo(requireUsername(username), peerUsername);
  }

  @Get("messages/:peerUsername/links")
  listLinks(
    @Param("peerUsername") peerUsername: string,
    @Headers("x-username") username?: string
  ) {
    return this.dmService.listLinks(requireUsername(username), peerUsername);
  }

  @Get("messages/:peerUsername")
  getMessages(
    @Param("peerUsername") peerUsername: string,
    @Query("limit") limit?: string,
    @Headers("x-username") username?: string,
    @Headers("x-user-id") userId?: string
  ) {
    return this.dmService.getMessages(
      requireUsername(username),
      peerUsername,
      limit ? Number(limit) : 50,
      parseOptionalUserId(userId)
    );
  }

  @Post("messages/:peerUsername")
  sendMessage(
    @Param("peerUsername") peerUsername: string,
    @Body()
    body: {
      content?: string;
      attachments?: unknown;
      task_ids?: unknown;
      reply_to_id?: unknown;
      write_behind?: boolean;
    },
    @Headers("x-username") username?: string,
    @Headers("x-write-behind") writeBehindHeader?: string
  ) {
    const useWriteBehind =
      Boolean(body?.write_behind) ||
      writeBehindHeader === "1" ||
      writeBehindHeader === "true";
    return this.dmService.sendMessage(requireUsername(username), peerUsername, {
      ...(body || {}),
      write_behind: useWriteBehind,
    });
  }

  @Post("messages/:peerUsername/read")
  markRead(
    @Param("peerUsername") peerUsername: string,
    @Headers("x-username") username?: string,
    @Headers("x-user-id") userId?: string
  ) {
    return this.dmService.markRead(
      requireUsername(username),
      peerUsername,
      parseOptionalUserId(userId)
    );
  }

  @Patch("messages/:messageId")
  editMessage(
    @Param("messageId", ParseIntPipe) messageId: number,
    @Body() body: { content?: string },
    @Headers("x-username") username?: string
  ) {
    return this.dmService.editMessage(
      requireUsername(username),
      messageId,
      body?.content || ""
    );
  }

  @Delete("messages/:messageId")
  deleteMessage(
    @Param("messageId", ParseIntPipe) messageId: number,
    @Headers("x-username") username?: string
  ) {
    return this.dmService.deleteMessage(requireUsername(username), messageId);
  }

  @Post("messages/:messageId/reactions")
  toggleReaction(
    @Param("messageId", ParseIntPipe) messageId: number,
    @Body() body: { emoji?: string },
    @Headers("x-username") username?: string
  ) {
    return this.dmService.toggleReaction(
      requireUsername(username),
      messageId,
      body?.emoji || ""
    );
  }

  @Post("messages/:peerUsername/forward")
  forwardMessage(
    @Param("peerUsername") peerUsername: string,
    @Body() body: { message_id?: number },
    @Headers("x-username") username?: string
  ) {
    return this.dmService.forwardMessage(
      requireUsername(username),
      peerUsername,
      Number(body?.message_id)
    );
  }
}
