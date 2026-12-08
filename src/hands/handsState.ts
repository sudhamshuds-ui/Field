import { create } from 'zustand'

/**
 * Hands mode, shared by the panel (the Camera switch) and the camera layer. Not a setting
 * of the piece: it is not saved, recorded in takes, or reset by Reset to defaults.
 */
type HandsState = {
  /** The Camera switch. The camera layer runs while this is on. */
  on: boolean
  /** Starting: asking for the camera and loading the model. Running: tracking. */
  status: 'off' | 'starting' | 'running'
  /** Why the camera could not start, shown under the switch until it is tried again. */
  error: string | null
  /** The preview card folded down to its button. */
  collapsed: boolean
  set: (patch: Partial<Omit<HandsState, 'set'>>) => void
}

export const useHands = create<HandsState>((set) => ({
  on: false,
  status: 'off',
  error: null,
  collapsed: false,
  set: (patch) => set(patch),
}))

/** A computer: a mouse or trackpad. Hands mode is offered only there. */
export const DESKTOP_QUERY = '(pointer: fine) and (hover: hover)'
