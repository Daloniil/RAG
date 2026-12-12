import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";

export const userKeys = {
  me: ["user", "me"] as const,
  profile: (username: string) => ["user", "profile", username] as const,
};

export function useMeQuery(enabled: boolean) {
  return useQuery({
    queryKey: userKeys.me,
    queryFn: () => api.me(),
    enabled,
  });
}

export function useUserProfileQuery(username: string | null) {
  return useQuery({
    queryKey: userKeys.profile(username || ""),
    queryFn: () => api.getUserProfileByUsername(username!),
    enabled: Boolean(username),
  });
}

export function useUpdateProfileMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      username?: string;
      position?: string;
      department?: string;
      bio?: string;
    }) => api.updateProfile(payload),
    onSuccess: (user) => {
      qc.setQueryData(userKeys.me, user);
      qc.invalidateQueries({ queryKey: ["board", "users"] });
      qc.invalidateQueries({ queryKey: ["dm", "conversations"] });
    },
  });
}

export function useUploadAvatarMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (dataUrl: string) => api.uploadAvatar(dataUrl),
    onSuccess: (user) => {
      qc.setQueryData(userKeys.me, user);
      qc.invalidateQueries({ queryKey: ["board", "users"] });
      qc.invalidateQueries({ queryKey: ["dm", "conversations"] });
    },
  });
}
