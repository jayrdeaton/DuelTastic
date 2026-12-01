import { nearestRider } from '@/shared/match/nearestRider'
import type { Player } from '@/shared/match/types'

const heads: Record<Player, { x: number; y: number }> = { 1: { x: 0, y: 10 }, 2: { x: 10, y: 0 }, 3: { x: 4, y: 10 }, 4: { x: 0, y: 2 } }
const headOf = (seat: Player) => heads[seat]

describe('nearestRider', () => {
  it('is the other rider in a round for two', () => {
    expect(nearestRider(1, [1, 2], headOf)).toBe(2)
    expect(nearestRider(2, [1, 2], headOf)).toBe(1)
  })

  it('is the nearest still in with more', () => {
    expect(nearestRider(1, [1, 2, 3, 4], headOf)).toBe(3)
    expect(nearestRider(1, [1, 2, 4], headOf)).toBe(4)
    expect(nearestRider(2, [1, 2, 3, 4], headOf)).toBe(4)
  })

  it('is the next seat round where two are as near', () => {
    const level = (seat: Player) => ({ 1: { x: 5, y: 5 }, 2: { x: 5, y: 0 }, 3: { x: 10, y: 5 }, 4: { x: 0, y: 5 } })[seat]
    expect(nearestRider(1, [1, 2, 3, 4], level)).toBe(2)
    expect(nearestRider(1, [1, 3, 4], level)).toBe(3)
    const fromThree = (seat: Player) => ({ 1: { x: 5, y: 0 }, 2: { x: 5, y: 10 }, 3: { x: 5, y: 5 }, 4: { x: 10, y: 5 } })[seat]
    expect(nearestRider(3, [1, 2, 3, 4], fromThree)).toBe(4)
    expect(nearestRider(3, [1, 2, 3], fromThree)).toBe(1)
  })

  it('is nobody alone', () => {
    expect(nearestRider(1, [1], headOf)).toBeNull()
  })
})
