import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { ChatAttachment } from "../../../shared/types";

export const dmKeys = {
  conversations: ["dm", "conversations"] as const,
  messages: (peer: string) => ["dm", "messages", peer] as const,
  attachments: (peer: string) => ["dm", "attachments", peer] as const,
  search: (peer: string, q: string) => ["dm", "search", peer, q] as const,
  info: (peer: string) => ["dm", "info", peer] as const,
  links: (peer: string) => ["dm", "links", peer] as const,
};

export function useDmInfoQuery(peer: string | null, enabled = true) {
  return useQuery({
    queryKey: dmKeys.info(peer || ""),
    queryFn: () => api.getDmInfo(peer!),
    enabled: Boolean(peer) && enabled,
  });
}

export function useDmLinksQuery(peer: string | null, enabled = true) {
  return useQuery({
    queryKey: dmKeys.links(peer || ""),
    queryFn: () => api.getDmLinks(peer!),
    enabled: Boolean(peer) && enabled,
  });
}

export function useDmAttachmentsQuery(peer: string | null, enabled = true) {
  return useInfiniteQuery({
    queryKey: dmKeys.attachments(peer || ""),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.getDmAttachments(peer!, 20, pageParam),
    getNextPageParam: (lastPage, allPages) =>
      lastPage.has_more
        ? allPages.reduce((sum, p) => sum + p.items.length, 0)
        : undefined,
    enabled: Boolean(peer) && enabled,
  });
}

export function useDmSearchQuery(peer: string | null, q: string) {
  return useQuery({
    queryKey: dmKeys.search(peer || "", q),
    queryFn: () => api.searchDmMessages(peer!, q),
    enabled: Boolean(peer) && q.trim().length > 0,
  });
}

export function useDmConversationsQuery(enabled = true) {
  return useQuery({
    queryKey: dmKeys.conversations,
    queryFn: () => api.getDmConversations(),
    enabled,
  });
}

export function useDmMessagesQuery(peer: string | null) {
  return useQuery({
    queryKey: dmKeys.messages(peer || ""),
    queryFn: () => api.getDmMessages(peer!, 100),
    enabled: Boolean(peer),
  });
}

export function useSendDmMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      peer,
      payload,
    }: {
      peer: string;
      payload: {
        content?: string;
        attachments?: ChatAttachment[];
        task_ids?: number[];
        reply_to_id?: number | null;
      };
    }) => api.sendDmMessage(peer, payload),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: dmKeys.conversations });
      qc.invalidateQueries({ queryKey: dmKeys.messages(vars.peer) });
    },
  });
}

export function useEditDmMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, content }: { messageId: number; content: string }) =>
      api.editDmMessage(messageId, content),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: dmKeys.conversations });
    },
  });
}

export function useDeleteDmMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (messageId: number) => api.deleteDmMessage(messageId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: dmKeys.conversations });
    },
  });
}

export function useToggleDmReactionMutation() {
  return useMutation({
    mutationFn: ({ messageId, emoji }: { messageId: number; emoji: string }) =>
      api.toggleDmReaction(messageId, emoji),
  });
}

export function useForwardDmMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ peer, messageId }: { peer: string; messageId: number }) =>
      api.forwardDmMessage(peer, messageId),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: dmKeys.conversations });
      qc.invalidateQueries({ queryKey: dmKeys.messages(vars.peer) });
    },
  });
}

export function useMarkDmReadMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (peer: string) => api.markDmRead(peer),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: dmKeys.conversations });
    },
  });
}
