import { create } from "zustand";

export type BoardSortMode =
  | "newest"
  | "oldest"
  | "priority_desc"
  | "priority_asc"
  | "updated"
  | "comments";

function getParam(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return new URLSearchParams(window.location.search).get(name) || fallback;
}

interface BoardUiState {
  searchQuery: string;
  filterPriority: string;
  filterAssignee: string;
  sortMode: BoardSortMode;
  setSearchQuery: (searchQuery: string) => void;
  setFilterPriority: (filterPriority: string) => void;
  setFilterAssignee: (filterAssignee: string) => void;
  setSortMode: (sortMode: BoardSortMode) => void;
}

export const useBoardStore = create<BoardUiState>((set) => ({
  searchQuery: getParam("search", ""),
  filterPriority: getParam("priority", "all"),
  filterAssignee: getParam("assignee", "all"),
  sortMode: (getParam("sort", "newest") as BoardSortMode) || "newest",
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setFilterPriority: (filterPriority) => set({ filterPriority }),
  setFilterAssignee: (filterAssignee) => set({ filterAssignee }),
  setSortMode: (sortMode) => set({ sortMode }),
}));
