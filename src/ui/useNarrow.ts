import { useSyncExternalStore } from 'react'
import { NARROW_QUERY } from '../settings.ts'

/** True on phones and short landscape screens (the tab bar layout). */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(NARROW_QUERY)
      mq.addEventListener('change', notify)
      return () => mq.removeEventListener('change', notify)
    },
    () => window.matchMedia(NARROW_QUERY).matches,
  )
}
