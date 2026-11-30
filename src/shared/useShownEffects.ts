import { useMemo } from 'react'

import type { Effects, SpeedKind } from './powerups'

// What's drawn of a rider's effects (EffectRings): which there are, as one object that only changes
// when that does. An engine makes a rider's effects afresh every tick, and when each runs out isn't
// drawn, so a board keyed on them would be rendered again every tick.
export function useShownEffects({ speed, reverse, shield }: { speed: { kind: SpeedKind } | null; reverse: object | null; shield: object | null }): Effects {
  const kind = speed?.kind ?? null
  const reversed = reverse !== null
  const shielded = shield !== null
  return useMemo(() => {
    const shown = { expiresAtTick: 0 }
    return { speed: kind && { kind, ...shown }, reverse: reversed ? shown : null, shield: shielded ? shown : null }
  }, [kind, reversed, shielded])
}
