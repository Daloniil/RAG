import { create } from "zustand";

interface DmUiState {
  selectedPeer: string | null;
  unreadTotal: number;
  setSelectedPeer: (selectedPeer: string | null) => void;
  setDmUnreadTotal: (unreadTotal: number) => void;
}

export const useDmStore = create<DmUiState>((set) => ({
  selectedPeer: null,
  unreadTotal: 0,
  setSelectedPeer: (selectedPeer) => set({ selectedPeer }),
  setDmUnreadTotal: (unreadTotal) => set({ unreadTotal }),
}));
