import { create } from "zustand";

/** "Everything you can do": the feature launcher (17 December 2026). */
interface LauncherState {
  isOpen: boolean;
  open: () => void;
  close: () => void;
}

export const useLauncherStore = create<LauncherState>((set) => ({
  isOpen: false,
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),
}));
