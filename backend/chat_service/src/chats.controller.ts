import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ChatsService } from "./chats.service";
import { parseUserIdHeader } from "./shared/utils/headers";

@Controller()
export class ChatsController {
  constructor(private readonly chatsService: ChatsService) {}

  @Get("chats")
  listChats(@Headers("x-user-id") userIdHeader?: string) {
    return this.chatsService.listChats(parseUserIdHeader(userIdHeader));
  }

  @Post("chats")
  createChat(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Body() body: { title?: string; type?: "normal" | "ephemeral" }
  ) {
    return this.chatsService.createChat(
      parseUserIdHeader(userIdHeader),
      body?.title || "Новый чат",
      body?.type === "ephemeral" ? "ephemeral" : "normal"
    );
  }

  @Get("chats/:chatId")
  async getChat(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string
  ) {
    const chat = await this.chatsService.getChat(parseUserIdHeader(userIdHeader), chatId);
    if (!chat) throw new NotFoundException("Chat not found");
    return chat;
  }

  @Delete("chats/:chatId")
  async deleteChat(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string
  ) {
    const deleted = await this.chatsService.deleteChat(parseUserIdHeader(userIdHeader), chatId);
    if (!deleted) throw new NotFoundException("Chat not found");
    return { deleted: true };
  }

  @Get("chats/:chatId/messages")
  getMessages(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string,
    @Query("limit") limit?: string,
    @Query("before_id") beforeId?: string
  ) {
    const parsedLimit = limit ? Number(limit) : 25;
    return this.chatsService.getMessages(
      parseUserIdHeader(userIdHeader),
      chatId,
      Number.isFinite(parsedLimit) ? parsedLimit : 25,
      beforeId || undefined
    );
  }

  @Post("chats/:chatId/messages")
  appendMessage(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string,
    @Body()
    body: {
      role: "user" | "assistant";
      content: string;
      attachments?: { url: string; contentType: string; sha256: string }[];
      trace_json?: unknown[] | null;
      reply_to_id?: string | null;
    }
  ) {
    return this.chatsService.appendMessage(parseUserIdHeader(userIdHeader), chatId, body);
  }

  @Patch("chats/:chatId/messages/:msgId")
  editMessage(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string,
    @Param("msgId") msgId: string,
    @Body() body: { content: string }
  ) {
    return this.chatsService.editMessage(parseUserIdHeader(userIdHeader), chatId, msgId, body?.content || "");
  }

  @Post("chats/:chatId/messages/:msgId/reactions")
  toggleReaction(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string,
    @Param("msgId") msgId: string,
    @Body() body: { emoji: string }
  ) {
    return this.chatsService.toggleReaction(parseUserIdHeader(userIdHeader), chatId, msgId, body?.emoji || "");
  }

  @Patch("chats/:chatId/summary")
  updateSummary(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string,
    @Body() body: { summary: string; summarized_count: number }
  ) {
    return this.chatsService.updateSummary(
      parseUserIdHeader(userIdHeader),
      chatId,
      body?.summary || "",
      Number(body?.summarized_count || 0)
    );
  }

  @Get("chats/:chatId/messages/slice")
  getMessagesSlice(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string,
    @Query("start") start?: string,
    @Query("end") end?: string
  ) {
    return this.chatsService.getMessagesSlice(
      parseUserIdHeader(userIdHeader),
      chatId,
      Number(start ?? 0),
      Number(end ?? -1)
    );
  }

  @Get("chats/:chatId/attachments")
  listAttachments(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string
  ) {
    return this.chatsService.listAttachments(
      parseUserIdHeader(userIdHeader),
      chatId,
      limit ? Number(limit) : 20,
      offset ? Number(offset) : 0
    );
  }

  @Get("chats/:chatId/search")
  searchMessages(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string,
    @Query("q") q?: string
  ) {
    return this.chatsService.searchMessages(parseUserIdHeader(userIdHeader), chatId, q || "");
  }

  @Get("chats/:chatId/info")
  getChatInfo(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string
  ) {
    return this.chatsService.getChatInfo(parseUserIdHeader(userIdHeader), chatId);
  }

  @Get("chats/:chatId/links")
  listLinks(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Param("chatId") chatId: string
  ) {
    return this.chatsService.listLinks(parseUserIdHeader(userIdHeader), chatId);
  }
}
