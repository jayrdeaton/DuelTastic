import { buildArenaObstacles, buildArenaOverpass, buildArenaPortals, overpassCells } from '@/shared/match/arenas'
import { GRID_CELL_PX } from '@/shared/match/constants'
import { startingStateFor } from '@/shared/match/grid'
import { PICKUP_FAIR_SLACK, pickupCell } from '@/shared/powerups'

// The boards a party round fills: an iPhone SE's and an iPhone 15's safe areas, an iPad mini's and a 13-inch
// iPad's windows, landscape and portrait, and a desktop window, at every grid size.
const WINDOWS = { 'iPhone SE': [375, 647], 'iPhone 15': [393, 759], 'iPad mini landscape': [1133, 744], 'iPad mini portrait': [744, 1133], 'iPad 13 landscape': [1376, 1032], 'iPad 13 portrait': [1032, 1376], desktop: [1168, 800] } as const
const BOARDS = Object.entries(WINDOWS).flatMap(([name, [width, height]]) => Object.entries(GRID_CELL_PX).map(([tier, cell]) => [name, tier, { cols: Math.floor(width / cell), rows: Math.floor(height / cell) }] as const))
const heads = (grid: { cols: number; rows: number }, count: number) => ([1, 2, 3, 4] as const).slice(0, count).map((seat) => startingStateFor(seat, grid, 'faceToFace', true, count).head)
const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))

describe.each([3, 4])('the arenas with %d riders', (count) => {
  it.each(BOARDS)('build something on a %s board at %s cells, clear of every start', (_name, _tier, grid) => {
    const starts = heads(grid, count)
    for (const variant of ['pillars', 'gauntlet'] as const) {
      const cells = buildArenaObstacles(variant, grid, 'faceToFace', true, count)
      expect(cells.length).toBeGreaterThan(0)
      for (const start of starts) expect(Math.min(...cells.map((cell) => apart(cell, start)))).toBeGreaterThanOrEqual(4)
    }
    const portals = buildArenaPortals('portals', grid, 'faceToFace', true, count)
    expect(portals).toHaveLength(2)
    const overpass = buildArenaOverpass('underpass', grid, 'faceToFace', true, count)!
    expect(overpass).not.toBeNull()
    // In the middle of the board, as far from everyone.
    expect(Math.abs((overpass.left + overpass.right) / 2 - (grid.cols - 1) / 2)).toBeLessThanOrEqual(0.5)
    for (const start of starts) for (const cell of overpassCells(overpass)) expect(apart(cell, start)).toBeGreaterThanOrEqual(5)
  })
})

describe('where a box turns up with four riders', () => {
  it('is about as far from the two nearest, so nobody is handed it', () => {
    const grid = { cols: 60, rows: 40 }
    const riders = heads(grid, 4)
    for (let i = 0; i < 50; i++) {
      const cell = pickupCell({ grid, heads: riders, blocked: () => false }, () => i / 50)!
      const steps = riders.map((head) => Math.abs(head.x - cell.x) + Math.abs(head.y - cell.y)).sort((a, b) => a - b)
      expect(steps[1] - steps[0]).toBeLessThanOrEqual(PICKUP_FAIR_SLACK)
    }
  })
})
