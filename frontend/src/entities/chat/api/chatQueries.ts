import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { ChatAttachment } from "../../../shared/types";

export const chatKeys = {
  list: ["chats"] as const,
  messages: (chatId: string) => ["chats", chatId, "messages"] as const,
  attachments: (chatId: string) => ["chats", chatId, "attachments"] as const,
  search: (chatId: string, q: string) => ["chats", chatId, "search", q] as const,
  info: (chatId: string) => ["chats", chatId, "info"] as const,
  links: (chatId: string) => ["chats", chatId, "links"] as const,
};

export function useChatInfoQuery(chatId: string | null, enabled = true) {
  return useQuery({
    queryKey: chatKeys.info(chatId || ""),
    queryFn: () => api.getChatInfo(chatId!),
    enabled: Boolean(chatId) && enabled,
  });
}

export function useChatLinksQuery(chatId: string | null, enabled = true) {
  return useQuery({
    queryKey: chatKeys.links(chatId || ""),
    queryFn: () => api.getChatLinks(chatId!),
    enabled: Boolean(chatId) && enabled,
  });
}

export function useChatAttachmentsQuery(chatId: string | null, enabled = true) {
  return useInfiniteQuery({
    queryKey: chatKeys.attachments(chatId || ""),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.getChatAttachments(chatId!, 20, pageParam),
    getNextPageParam: (lastPage, allPages) =>
      lastPage.has_more
        ? allPages.reduce((sum, p) => sum + p.items.length, 0)
        : undefined,
    enabled: Boolean(chatId) && enabled,
  });
}

export function useChatSearchQuery(chatId: string | null, q: string) {
  return useQuery({
    queryKey: chatKeys.search(chatId || "", q),
    queryFn: () => api.searchChatMessages(chatId!, q),
    enabled: Boolean(chatId) && q.trim().length > 0,
  });
}

export function useChatsQuery(enabled: boolean) {
  return useQuery({
    queryKey: chatKeys.list,
    queryFn: () => api.getChats(),
    enabled,
  });
}

export function useCreateChatMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (title?: string) => api.createChat(title),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatKeys.list });
    },
  });
}

export function useDeleteChatMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (chatId: string) => api.deleteChat(chatId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chatKeys.list });
    },
  });
}

export function useSendMessageMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      chatId,
      message,
      replyToId,
      attachments,
    }: {
      chatId: string;
      message: string;
      replyToId?: string | null;
      attachments?: ChatAttachment[];
    }) => api.sendMessage(chatId, message, replyToId, attachments),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: chatKeys.list });
      qc.invalidateQueries({ queryKey: chatKeys.messages(vars.chatId) });
    },
  });
}

export function useEditMessageMutation() {
  return useMutation({
    mutationFn: ({
      chatId,
      msgId,
      content,
    }: {
      chatId: string;
      msgId: string;
      content: string;
    }) => api.editMessage(chatId, msgId, content),
  });
}

export function useToggleReactionMutation() {
  return useMutation({
    mutationFn: ({
      chatId,
      msgId,
      emoji,
    }: {
      chatId: string;
      msgId: string;
      emoji: string;
    }) => api.toggleReaction(chatId, msgId, emoji),
  });
}
