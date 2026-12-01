import { splitWallPoints } from '@/shared/match/SplitWalls'
import type { OrientationMode, Player } from '@/shared/match/types'

// Each seat's share of the board's edge (SplitWalls), drawn wholly on the board: along the edge itself its outer
// half was off the canvas, and a board as wide as the screen had half a wall at its sides.

const GRID = { cols: 50, rows: 90 }
const CELL = 8
const STROKE = 1.5
const WIDTH = 400
const HEIGHT = 720
const points = (seat: Player, seatCount = 2, orientation: OrientationMode = 'faceToFace') => splitWallPoints(GRID, CELL, STROKE, orientation, false, seat, seatCount)

describe('splitWallPoints', () => {
  it('keeps the whole stroke on the board, for every seat of every round', () => {
    for (const orientation of ['faceToFace', 'sideBySide'] as const)
      for (const seatCount of [2, 3, 4])
        for (let seat = 1; seat <= seatCount; seat++)
          for (const [x, y] of points(seat as Player, seatCount, orientation)) {
            expect(x).toBeGreaterThanOrEqual(STROKE / 2)
            expect(x).toBeLessThanOrEqual(WIDTH - STROKE / 2)
            expect(y).toBeGreaterThanOrEqual(STROKE / 2)
            expect(y).toBeLessThanOrEqual(HEIGHT - STROKE / 2)
          }
  })

  it('runs up to the line between two zones, where the next seat takes over', () => {
    expect(points(1)).toEqual([
      [399.25, 360],
      [399.25, 719.25],
      [0.75, 719.25],
      [0.75, 360]
    ])
    expect(points(1, 4)).toEqual([
      [200, 719.25],
      [0.75, 719.25],
      [0.75, 360]
    ])
  })
})
