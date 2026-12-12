import { create } from "zustand";
import { setStoredToken } from "../../../shared/api/client";
import { User } from "../../../shared/types";

interface AuthState {
  user: User | null;
  authLoading: boolean;
  setUser: (user: User | null) => void;
  setAuthLoading: (loading: boolean) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  authLoading: true,
  setUser: (user) => set({ user }),
  setAuthLoading: (authLoading) => set({ authLoading }),
  logout: () => {
    setStoredToken(null);
    set({ user: null });
  },
}));
