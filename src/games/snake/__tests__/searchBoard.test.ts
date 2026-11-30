import { ALL_DIRECTIONS, cellKey, isInBounds, stepCell, wrapCell } from '@tastic/grid'

import { GridCell, GridSize } from '@/games/snake/types'
import { snakeSearchBoard } from '@/games/snake/utils/snakeAi'
import { countFrom, distanceFrom } from '@/shared/searchBoard'

// The string-keyed searches Snake's CPU used to run (2026-11-29), kept as the reference the walk by
// number has to agree with: the same cells counted, in the same order up to the cap, and the same
// distances, through portals, tunnels (whose cells are never in the way) and wrapping edges.
function referenceCount(start: GridCell, grid: GridSize, occupied: ReadonlySet<string>, maxCount: number, portals: ReadonlyMap<string, GridCell>, tunnelCellSet: ReadonlySet<string>, wrapEdges: boolean): number {
  const isBlocked = (key: string): boolean => !tunnelCellSet.has(key) && occupied.has(key)
  if (!isInBounds(start, grid) || isBlocked(cellKey(start))) return 0
  const visited = new Set<string>([cellKey(start)])
  const queue: GridCell[] = [start]
  let head = 0
  while (head < queue.length && queue.length < maxCount) {
    const cell = queue[head]
    head++
    for (const direction of ALL_DIRECTIONS) {
      let next = stepCell(cell, direction)
      if (wrapEdges && !isInBounds(next, grid)) next = wrapCell(next, grid)
      let key = cellKey(next)
      if (portals.has(key)) {
        next = portals.get(key)!
        key = cellKey(next)
      }
      if (visited.has(key) || !isInBounds(next, grid) || isBlocked(key)) continue
      visited.add(key)
      queue.push(next)
    }
  }
  return queue.length
}

function referenceDistance(start: GridCell, grid: GridSize, occupied: ReadonlySet<string>, targets: ReadonlySet<string>, maxCount: number, portals: ReadonlyMap<string, GridCell>, tunnelCellSet: ReadonlySet<string>, wrapEdges: boolean): number | null {
  const isBlocked = (key: string): boolean => !tunnelCellSet.has(key) && occupied.has(key)
  if (!isInBounds(start, grid) || isBlocked(cellKey(start))) return null
  if (targets.has(cellKey(start))) return 0
  const visited = new Set<string>([cellKey(start)])
  const queue: { cell: GridCell; dist: number }[] = [{ cell: start, dist: 0 }]
  let head = 0
  while (head < queue.length && queue.length < maxCount) {
    const { cell, dist } = queue[head]
    head++
    for (const direction of ALL_DIRECTIONS) {
      let next = stepCell(cell, direction)
      if (wrapEdges && !isInBounds(next, grid)) next = wrapCell(next, grid)
      let key = cellKey(next)
      if (portals.has(key)) {
        next = portals.get(key)!
        key = cellKey(next)
      }
      if (visited.has(key) || !isInBounds(next, grid) || isBlocked(key)) continue
      if (targets.has(key)) return dist + 1
      visited.add(key)
      queue.push({ cell: next, dist: dist + 1 })
    }
  }
  return null
}

// Small deterministic PRNG so a failure reproduces.
function seededRandom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

const NONE: ReadonlySet<string> = new Set()
const NO_PORTALS: ReadonlyMap<string, GridCell> = new Map()

describe("a search of Snake's board", () => {
  it('finds the step distance on an open grid', () => {
    const board = snakeSearchBoard({ cols: 10, rows: 10 }, NONE, NO_PORTALS, NONE, false)
    expect(distanceFrom(board, { x: 0, y: 0 }, new Set(['9,9']))).toBe(18)
  })

  it('returns 0 on a target and null when the start is blocked or every target is walled off', () => {
    const board = (...taken: string[]) => snakeSearchBoard({ cols: 5, rows: 5 }, new Set(taken), NO_PORTALS, NONE, false)
    expect(distanceFrom(board(), { x: 2, y: 2 }, new Set(['2,2']))).toBe(0)
    expect(distanceFrom(board('2,2'), { x: 2, y: 2 }, new Set(['0,0']))).toBeNull()
    expect(distanceFrom(board('1,0', '0,1'), { x: 2, y: 2 }, new Set(['0,0']))).toBeNull()
  })

  it('wraps edges, follows portals, and walks through whatever is in a tunnel', () => {
    const grid = { cols: 10, rows: 10 }
    expect(distanceFrom(snakeSearchBoard(grid, NONE, NO_PORTALS, NONE, true), { x: 0, y: 5 }, new Set(['9,5']))).toBe(1)
    expect(distanceFrom(snakeSearchBoard(grid, NONE, new Map([['2,1', { x: 7, y: 8 }]]), NONE, false), { x: 1, y: 1 }, new Set(['8,8']))).toBe(2)
    const wall = new Set(Array.from({ length: 10 }, (_, y) => `4,${y}`))
    expect(distanceFrom(snakeSearchBoard(grid, wall, NO_PORTALS, NONE, false), { x: 3, y: 5 }, new Set(['5,5']))).toBeNull()
    expect(distanceFrom(snakeSearchBoard(grid, wall, NO_PORTALS, new Set(['4,5']), false), { x: 3, y: 5 }, new Set(['5,5']))).toBe(2)
  })

  it('agrees with the string-keyed reference on random boards', () => {
    const random = seededRandom(42)
    const pick = (n: number) => Math.floor(random() * n)
    for (let trial = 0; trial < 400; trial++) {
      const grid = { cols: 3 + pick(20), rows: 3 + pick(20) }
      const cell = (): GridCell => ({ x: pick(grid.cols), y: pick(grid.rows) })
      const occupied = new Set<string>()
      const tunnelCellSet = new Set<string>()
      const targets = new Set<string>()
      const portals = new Map<string, GridCell>()
      const density = random() * 0.4
      for (let i = 0; i < grid.cols * grid.rows * density; i++) occupied.add(cellKey(cell()))
      for (let i = 0; i < pick(6); i++) tunnelCellSet.add(cellKey(cell()))
      for (let i = 0; i < 1 + pick(3); i++) targets.add(cellKey(cell()))
      if (random() < 0.5) {
        const a = { x: 1 + pick(grid.cols - 2), y: 1 + pick(grid.rows - 2) }
        const b = { x: 1 + pick(grid.cols - 2), y: 1 + pick(grid.rows - 2) }
        if (cellKey(a) !== cellKey(b)) {
          portals.set(cellKey(a), b)
          portals.set(cellKey(b), a)
        }
      }
      const maxCount = random() < 0.3 ? 1 + pick(grid.cols * grid.rows) : Infinity
      const wrapEdges = random() < 0.5
      const board = snakeSearchBoard(grid, occupied, portals, tunnelCellSet, wrapEdges)
      // Several searches of the one board, as a tick's are.
      for (const start of [cell(), cell(), cell()]) {
        expect(countFrom(board, start, maxCount)).toBe(referenceCount(start, grid, occupied, maxCount, portals, tunnelCellSet, wrapEdges))
        expect(distanceFrom(board, start, targets, maxCount)).toBe(referenceDistance(start, grid, occupied, targets, maxCount, portals, tunnelCellSet, wrapEdges))
      }
    }
  })
})
