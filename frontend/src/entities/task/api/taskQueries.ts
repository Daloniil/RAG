import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";
import { ChatAttachment } from "../../../shared/types";

export const taskKeys = {
  users: ["board", "users"] as const,
  tasks: (filters?: {
    priority?: string;
    assignee_username?: string;
    search?: string;
    sort?: string;
  }) => ["board", "tasks", filters || {}] as const,
  task: (taskId: number) => ["board", "task", taskId] as const,
};

export function useBoardUsersQuery(enabled = true) {
  return useQuery({
    queryKey: taskKeys.users,
    queryFn: () => api.getBoardUsers(),
    enabled,
  });
}

export function useBoardTasksQuery(filters?: {
  priority?: string;
  assignee_username?: string;
  search?: string;
  sort?: string;
}) {
  return useQuery({
    queryKey: taskKeys.tasks(filters),
    queryFn: () => api.getBoardTasks(filters),
  });
}

export function useBoardTaskQuery(taskId: number | null) {
  return useQuery({
    queryKey: taskKeys.task(taskId || 0),
    queryFn: () => api.getBoardTask(taskId!),
    enabled: Boolean(taskId),
  });
}

export function useCreateBoardTaskMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      title: string;
      description?: string;
      status?: string;
      priority?: string;
      assignee_username?: string | null;
      attachments?: ChatAttachment[];
    }) => api.createBoardTask(payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["board", "tasks"] });
    },
  });
}

export function useUpdateBoardTaskMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      taskId,
      payload,
    }: {
      taskId: number;
      payload: {
        title?: string;
        description?: string;
        status?: string;
        priority?: string;
        assignee_username?: string | null;
        attachments?: ChatAttachment[];
      };
    }) => api.updateBoardTask(taskId, payload),
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ["board", "tasks"] });
      qc.invalidateQueries({ queryKey: taskKeys.task(updated.id) });
    },
  });
}

export function useDeleteBoardTaskMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: number) => api.deleteBoardTask(taskId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["board", "tasks"] });
    },
  });
}

export function useAddBoardCommentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      taskId,
      content,
      attachments,
    }: {
      taskId: number;
      content: string;
      attachments?: ChatAttachment[];
    }) => api.addBoardComment(taskId, content, attachments),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: taskKeys.task(vars.taskId) });
      qc.invalidateQueries({ queryKey: ["board", "tasks"] });
    },
  });
}

export function useDeleteBoardCommentMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, commentId }: { taskId: number; commentId: number }) =>
      api.deleteBoardComment(taskId, commentId),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: taskKeys.task(vars.taskId) });
      qc.invalidateQueries({ queryKey: ["board", "tasks"] });
    },
  });
}
