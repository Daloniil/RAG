import { create } from "zustand";

export type PageView = "dm" | "chat" | "board";

function getInitialPageView(): PageView {
  if (typeof window === "undefined") return "chat";
  if (window.location.pathname.startsWith("/board")) return "board";
  if (window.location.pathname.startsWith("/dm")) return "dm";
  return "chat";
}

function getInitialBoardTaskId(): number | null {
  if (typeof window === "undefined" || !window.location.pathname.startsWith("/board")) return null;
  const raw = new URLSearchParams(window.location.search).get("task");
  const id = raw ? Number(raw) : null;
  return id && Number.isInteger(id) && id > 0 ? id : null;
}

interface UiState {
  pageView: PageView;
  showProfileModal: boolean;
  viewingUsername: string | null;
  quickTaskId: number | null;
  boardTaskId: number | null;
  lightboxUrl: string | null;
  setPageView: (pageView: PageView) => void;
  setShowProfileModal: (showProfileModal: boolean) => void;
  setViewingUsername: (viewingUsername: string | null) => void;
  setQuickTaskId: (quickTaskId: number | null) => void;
  setBoardTaskId: (boardTaskId: number | null) => void;
  setLightboxUrl: (lightboxUrl: string | null) => void;
}

export const useUiStore = create<UiState>((set) => ({
  pageView: getInitialPageView(),
  showProfileModal: false,
  viewingUsername: null,
  quickTaskId: null,
  boardTaskId: getInitialBoardTaskId(),
  lightboxUrl: null,
  setPageView: (pageView) => set({ pageView }),
  setShowProfileModal: (showProfileModal) => set({ showProfileModal }),
  setViewingUsername: (viewingUsername) => set({ viewingUsername }),
  setQuickTaskId: (quickTaskId) => set({ quickTaskId }),
  setBoardTaskId: (boardTaskId) => set({ boardTaskId }),
  setLightboxUrl: (lightboxUrl) => set({ lightboxUrl }),
}));
