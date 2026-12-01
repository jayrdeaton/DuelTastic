import { defaultColors, getContrastRatio, getThirdColor } from '@rific/auto-paper'
import { colorDistance } from '@tastic/shell'

import { partyAccent } from '@/games/snake/utils/accentColor'
import { gateColors } from '@/shared/match/gateColors'
import { EFFECT_COLORS } from '@/shared/powerups'

// A party's food and stripes (accentColor.ts). Its CPUs' colors are the shell's (cpuColors.ts).

const SWATCHES = defaultColors.map(({ value }) => value)
const [BLUE, RED, EMERALD, YELLOW] = ['#2196f3', '#f44336', '#4caf50', '#fdd835']
const FOUR = [BLUE, RED, EMERALD, YELLOW]
const nearest = (color: string, others: readonly string[]) => Math.min(...others.map((other) => colorDistance(color, other)))

describe('partyAccent', () => {
  it('is clear of all four snakes, further from them than the theme made of two', () => {
    for (const dark of [true, false]) {
      expect(nearest(partyAccent(FOUR, dark), FOUR)).toBeGreaterThan(0.2)
      expect(nearest(partyAccent(FOUR, dark), FOUR)).toBeGreaterThan(nearest(getThirdColor(BLUE, RED), FOUR))
    }
  })

  it('is not the blue of the fourth snake, as a yellow snake and a red one made it', () => {
    const snakes = [YELLOW, RED, EMERALD, BLUE]
    expect(colorDistance(getThirdColor(YELLOW, RED), BLUE)).toBeLessThan(0.05)
    expect(nearest(partyAccent(snakes, true), snakes)).toBeGreaterThan(0.2)
  })

  it('stands apart from every snake whatever two people pick, and shows on either board', () => {
    for (const first of SWATCHES)
      for (const second of SWATCHES) {
        const snakes = [first, second, EMERALD, YELLOW]
        expect(nearest(partyAccent(snakes, true), snakes)).toBeGreaterThan(0.12)
      }
    expect(getContrastRatio(partyAccent(FOUR, true), '#0F0F0F')).toBeGreaterThan(3)
    expect(getContrastRatio(partyAccent(FOUR, false), '#F0F0F0')).toBeGreaterThan(3)
  })

  it('leaves the gates clear of it', () => {
    const accent = partyAccent(FOUR, true)
    const { pairs } = gateColors({ primary: BLUE, secondary: RED, tertiary: accent, background: '#0F0F0F' }, true, [EMERALD, YELLOW])
    for (const gate of pairs) expect(nearest(gate, [...FOUR, accent, ...Object.values(EFFECT_COLORS)])).toBeGreaterThan(0.06)
  })
})
