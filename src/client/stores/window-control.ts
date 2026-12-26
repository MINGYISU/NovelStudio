import { create } from 'zustand';

/** This window's id, shown in the window and listed by the command line. New on every load. */
export const WINDOW_ID: string = crypto.randomUUID();

/** Whether commands may move this window (CLI-05). Never stored: off again after a reload. */
export const useControlStore = create<{ enabled: boolean; setEnabled: (on: boolean) => void }>(
  (set) => ({ enabled: false, setEnabled: (enabled) => set({ enabled }) }),
);
