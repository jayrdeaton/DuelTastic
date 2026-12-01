import { getOklchHex } from '@rific/auto-paper'
import { colorDistance } from '@tastic/shell'

import { boardTone } from '@/shared/match/gateColors'

// The color of a party's food and the stripe down every snake's back: the hue furthest from every snake there
// is. For two it's the theme's tertiary, which is made of seats 1's and 2's colors alone and can land on a third
// or fourth snake's (a yellow snake and a red one make it the blue of the fourth's, 2026-12-01).
export function partyAccent(snakeColors: readonly string[], dark: boolean): string {
  const tone = boardTone(dark)
  let best = ''
  let furthest = -1
  for (let h = 0; h < 360; h++) {
    const color = getOklchHex({ ...tone, h })
    const nearest = Math.min(...snakeColors.map((other) => colorDistance(color, other)))
    if (nearest > furthest) {
      best = color
      furthest = nearest
    }
  }
  return best
}
