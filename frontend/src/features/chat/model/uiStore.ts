import { create } from "zustand";

export type PageView = "dm" | "chat" | "board";
export type InspectorTab = "trace" | "tools" | "memory" | "docs";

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
  showInspector: boolean;
  wideInspector: boolean;
  activeTab: InspectorTab;
  showProfileModal: boolean;
  viewingUsername: string | null;
  quickTaskId: number | null;
  boardTaskId: number | null;
  lightboxUrl: string | null;
  setPageView: (pageView: PageView) => void;
  setShowInspector: (v: boolean | ((prev: boolean) => boolean)) => void;
  toggleInspector: () => void;
  toggleWideInspector: () => void;
  setActiveTab: (activeTab: InspectorTab) => void;
  setShowProfileModal: (showProfileModal: boolean) => void;
  setViewingUsername: (viewingUsername: string | null) => void;
  setQuickTaskId: (quickTaskId: number | null) => void;
  setBoardTaskId: (boardTaskId: number | null) => void;
  setLightboxUrl: (lightboxUrl: string | null) => void;
}

export const useUiStore = create<UiState>((set) => ({
  pageView: getInitialPageView(),
  showInspector: false,
  wideInspector: false,
  activeTab: "trace",
  showProfileModal: false,
  viewingUsername: null,
  quickTaskId: null,
  boardTaskId: getInitialBoardTaskId(),
  lightboxUrl: null,
  setPageView: (pageView) => set({ pageView }),
  setShowInspector: (v) =>
    set((state) => ({
      showInspector: typeof v === "function" ? v(state.showInspector) : v,
    })),
  toggleInspector: () => set((state) => ({ showInspector: !state.showInspector })),
  toggleWideInspector: () => set((state) => ({ wideInspector: !state.wideInspector })),
  setActiveTab: (activeTab) => set({ activeTab }),
  setShowProfileModal: (showProfileModal) => set({ showProfileModal }),
  setViewingUsername: (viewingUsername) => set({ viewingUsername }),
  setQuickTaskId: (quickTaskId) => set({ quickTaskId }),
  setBoardTaskId: (boardTaskId) => set({ boardTaskId }),
  setLightboxUrl: (lightboxUrl) => set({ lightboxUrl }),
}));
