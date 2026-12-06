import { create } from 'zustand'

interface ServerStatusState {
  // True while the hosted backend is starting up after sleeping.
  waking: boolean
  setWaking: (waking: boolean) => void
}

export const useServerStatus = create<ServerStatusState>()((set) => ({
  waking: false,
  setWaking: (waking) => set({ waking }),
}))

export const WAKING_MESSAGE = 'Waking the server up — this can take up to a minute'
