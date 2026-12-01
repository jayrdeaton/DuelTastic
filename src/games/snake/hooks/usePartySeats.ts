import { useMemo } from 'react'

import type { PlayerMap } from '@/games/snake/types'

// What each seat has of something: a party's third and fourth seats', undefined where it has no such seat,
// and the first and second every round has. The same object until one of them changes, so it can be handed
// to the memoized input layers and badges, which a tick must not render again.
export function usePartySeats<T>([third, fourth]: readonly [T | undefined, T | undefined], [first, second]: readonly [T, T]): PlayerMap<T> {
  return useMemo(() => ({ 1: first, 2: second, ...(third !== undefined && { 3: third }), ...(fourth !== undefined && { 4: fourth }) }), [first, second, third, fourth])
}
