import { useQuery } from "@tanstack/react-query";
import { api } from "../../../shared/api/client";

export const inspectorKeys = {
  tools: ["inspector", "tools"] as const,
  memory: ["inspector", "memory"] as const,
  docs: ["inspector", "docs"] as const,
};

export function useToolsQuery(enabled: boolean) {
  return useQuery({
    queryKey: inspectorKeys.tools,
    queryFn: () => api.getTools(),
    enabled,
  });
}

export function useMemoryQuery(enabled: boolean) {
  return useQuery({
    queryKey: inspectorKeys.memory,
    queryFn: () => api.getMemory(),
    enabled,
  });
}

export function useDocsQuery(enabled: boolean) {
  return useQuery({
    queryKey: inspectorKeys.docs,
    queryFn: () => api.getDocs(),
    enabled,
  });
}
