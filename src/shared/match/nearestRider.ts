import type { GridCell } from '@tastic/grid'

import type { Player } from '@/shared/match/types'

// The rider a powerup aimed at "the other rider" hits: in a round for two, the other one. With more it's
// the nearest still in, head to head through the board, where a child can see who it'll be, and the seat
// next round from the one using it where two are as near. Null with nobody left to hit.
export function nearestRider(from: Player, seatsIn: readonly Player[], headOf: (seat: Player) => GridCell): Player | null {
  const at = headOf(from)
  let nearest: Player | null = null
  let best = Infinity
  // Seat order starting after `from`, so the first of two as near is the next seat round.
  const others = [...seatsIn.filter((seat) => seat > from), ...seatsIn.filter((seat) => seat < from)]
  for (const seat of others) {
    const { x, y } = headOf(seat)
    const distance = (x - at.x) ** 2 + (y - at.y) ** 2
    if (distance < best) {
      best = distance
      nearest = seat
    }
  }
  return nearest
}
