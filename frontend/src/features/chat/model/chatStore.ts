import { create } from "zustand";

interface ChatUiState {
  activeChatId: string | null;
  selectedMsgId: string | null;
  setActiveChatId: (activeChatId: string | null) => void;
  setSelectedMsgId: (selectedMsgId: string | null) => void;
}

export const useChatStore = create<ChatUiState>((set) => ({
  activeChatId: null,
  selectedMsgId: null,
  setActiveChatId: (activeChatId) => set({ activeChatId }),
  setSelectedMsgId: (selectedMsgId) => set({ selectedMsgId }),
}));
