import { type GridCell, type GridSize, isInBounds } from '@tastic/grid'

import type { Axis, Overpass } from './match/arenas'

// The searches Trap's and Snake's CPUs choose their turns by: how much room there is past a step, and
// how far off the nearest box or food is. They walk the board by number rather than by string key. They
// run three to eight times a tick, hundreds of cells each, and on a slower phone's JS thread they were
// the tick: 30 of Trap's 35ms on an LG Stylo 6 and 71 of Snake's, which held the steps hundreds of ms
// late (CLAUDE.md, "Android performance on the LG Stylo 6"). So a tick's searches share one SearchBoard,
// read off its occupied keys once, and the walk itself does one array read per neighbor: no bounds
// check, no key, nothing allocated per cell. Same results as a search by string key, which each game's
// searchBoard.test.ts keeps as the reference.

// What a board cell is to a search, one byte a cell. The board has a border of cells round it, so a
// step off the edge lands on one of those rather than needing a bounds check. FREE and BLOCKED are
// the plain cases; anything else is resolved by `enter` below.
const FREE = 0
const BLOCKED = 1
// A portal's entrance: stepping in comes out at its exit.
const PORTAL = 2
// A border cell on a board whose edges wrap: stepping in comes out at the opposite edge.
const WRAP = 3
// A cell of Trap's Overpass, kept under two levels (its utils/overpass.ts's stepKey).
const CROSSING = 4
// A cell distanceFrom is looking for.
const TARGET = 5

// A cell of the crossing, and a portal's entrance, keep what's on them apart from what they are: in
// a plane of their own past the board's, each `planeSize` long. The crossing has one a level.
const H_PLANE = 1
const V_PLANE = 2
const PORTAL_PLANE = 3
const PLANES = 4

// A board read for searching. Cells are numbered (y + 1) * width + x + 1, the border included.
export interface SearchBoard {
  grid: GridSize
  width: number
  planeSize: number
  cells: Uint8Array
  // Each portal entrance's exit, or -1 for an exit off the board, which nothing can step through.
  exits: Map<number, number> | null
  overpass: Overpass | null
}

// Where a key ("x,y", or Trap's "x,y|h" or "x,y|v", its utils/overpass.ts's stepKey) is read into: its cell, and the
// level it's on, 0 for a plain key. False for a key off the board or of any other shape.
const read = { x: 0, y: 0, level: 0 }
function readKey(key: string, cols: number, rows: number): boolean {
  const end = key.length
  let i = 0
  let x = 0
  let c = key.charCodeAt(0)
  while (c >= 48 && c <= 57) {
    x = x * 10 + (c - 48)
    c = key.charCodeAt(++i)
  }
  if (i === 0 || c !== 44 || x >= cols) return false
  const from = ++i
  let y = 0
  c = key.charCodeAt(i)
  while (c >= 48 && c <= 57) {
    y = y * 10 + (c - 48)
    c = key.charCodeAt(++i)
  }
  if (i === from || y >= rows) return false
  let level = 0
  if (i < end) {
    if (c !== 124 || end !== i + 2) return false
    const axis = key.charCodeAt(i + 1)
    if (axis === 104) level = H_PLANE
    else if (axis === 118) level = V_PLANE
    else return false
  }
  read.x = x
  read.y = y
  read.level = level
  return true
}

function indexOf(x: number, y: number, width: number): number {
  return (y + 1) * width + x + 1
}

// Reads the board for a tick's searches. `occupied` is what's taken (each game's engine builds it).
// `portals` is each entrance's key to its exit (its buildPortalLookup); only an entrance on the board
// is read, which is every portal. With `wrapEdges` a step off the edge comes out at the opposite one.
export function makeSearchBoard(grid: GridSize, occupied: ReadonlySet<string>, portals: ReadonlyMap<string, GridCell> = new Map(), wrapEdges: boolean = false, overpass: Overpass | null = null): SearchBoard {
  const { cols, rows } = grid
  const width = cols + 2
  const planeSize = width * (rows + 2)
  // The planes past the first are only there for a board with a portal or a crossing.
  const cells = new Uint8Array(planeSize * (portals.size > 0 || overpass ? PLANES : 1))

  const edge = wrapEdges ? WRAP : BLOCKED
  cells.fill(edge, 0, width)
  cells.fill(edge, planeSize - width, planeSize)
  for (let i = width; i < planeSize; i += width) {
    cells[i] = edge
    cells[i + width - 1] = edge
  }
  if (overpass) {
    for (let y = Math.max(0, overpass.top); y <= Math.min(rows - 1, overpass.bottom); y++) {
      cells.fill(CROSSING, indexOf(Math.max(0, overpass.left), y, width), indexOf(Math.min(cols - 1, overpass.right), y, width) + 1)
    }
  }
  let exits: Map<number, number> | null = null
  if (portals.size > 0) {
    exits = new Map()
    for (const [key, exit] of portals) {
      if (!readKey(key, cols, rows) || read.level !== 0) continue
      const index = indexOf(read.x, read.y, width)
      cells[index] = PORTAL
      exits.set(index, isInBounds(exit, grid) ? indexOf(exit.x, exit.y, width) : -1)
    }
  }
  for (const key of occupied) {
    if (!readKey(key, cols, rows)) continue
    const index = indexOf(read.x, read.y, width)
    const kind = cells[index]
    // A crossing cell is only ever blocked on a level, and only a crossing cell has levels.
    if (kind === CROSSING) {
      if (read.level !== 0) cells[index + read.level * planeSize] = BLOCKED
    } else if (read.level === 0) {
      if (kind === PORTAL) cells[index + PORTAL_PLANE * planeSize] = BLOCKED
      else cells[index] = BLOCKED
    }
  }
  return { grid, width, planeSize, cells, exits, overpass }
}

// Where what's on a cell is kept, for a rider going along `axis` there.
function slotAt({ cells, planeSize }: SearchBoard, index: number, axis: Axis): number {
  const kind = cells[index]
  if (kind === CROSSING) return index + (axis === 'h' ? H_PLANE : V_PLANE) * planeSize
  if (kind === PORTAL) return index + PORTAL_PLANE * planeSize
  return index
}

function slotOf(board: SearchBoard, cell: GridCell, axis: Axis): number {
  return slotAt(board, indexOf(cell.x, cell.y, board.width), axis)
}

// Whether a cell on the board is taken for a rider going along `axis` there (which only matters on the
// Overpass).
export function isBlocked(board: SearchBoard, cell: GridCell, axis: Axis = 'v'): boolean {
  return board.cells[slotOf(board, cell, axis)] === BLOCKED
}

// Takes or frees a cell on the board, for a rider going along `axis` there: a search from part way
// through a move, put back once it's done.
export function setBlocked(board: SearchBoard, cell: GridCell, blocked: boolean, axis: Axis = 'v'): void {
  board.cells[slotOf(board, cell, axis)] = blocked ? BLOCKED : FREE
}

// What `land` answers with besides a slot: the step lands nowhere, or on a target.
const NOWHERE = -1
const FOUND = -2

// Where a step into a cell that isn't simply free or taken lands, in a walk that has marked `mark`:
// round the edge first (a wrap), then out of a portal, then onto its level of the crossing, as a
// rider's step does (Trap's tickGame, Snake's tickSnake).
function land(board: SearchBoard, mark: Uint8Array, targetCells: ReadonlySet<number> | null, into: number, axis: Axis): number {
  const { cells, width, exits, grid } = board
  let index = into
  if (cells[index] === WRAP) {
    const column = index % width
    const row = (index - column) / width
    index = indexOf((column - 1 + grid.cols) % grid.cols, (row - 1 + grid.rows) % grid.rows, width)
  }
  if (cells[index] === PORTAL) {
    index = exits!.get(index)!
    if (index === -1) return NOWHERE
  }
  const slot = slotAt(board, index, axis)
  if (mark[slot] === BLOCKED) return NOWHERE
  return targetCells !== null && targetCells.has(index) ? FOUND : slot
}

// How many cells a rider could reach from `start`, stepping four ways without crossing a taken cell
// or the board's edge: the "how much room is left to survive in" heuristic a CPU scores each turn by.
// Breadth first, and the walk stops once it has found `maxCount` cells (up to three more, the ones
// the last cell it took in adds), so its cost doesn't grow with the board: see each game's
// CPU_FLOOD_FILL_CAP for why an exact count past that is never needed. A cell of the Overpass's crossing counts once on
// each level, and a rider only goes straight on from it. `startAxis` is the way `start` itself was
// reached, for a start on the crossing.
export function countFrom(board: SearchBoard, start: GridCell, maxCount: number = Infinity, startAxis: Axis = 'v'): number {
  return walk(board, start, maxCount, startAxis, null).count
}

// How many steps from `start` the nearest of `targets` is (cell keys), or null when the same walk
// reaches none of them within `maxCount` cells.
export function distanceFrom(board: SearchBoard, start: GridCell, targets: ReadonlySet<string>, maxCount: number = Infinity, startAxis: Axis = 'v'): number | null {
  return walk(board, start, maxCount, startAxis, targets).distance
}

function walk(board: SearchBoard, start: GridCell, maxCount: number, startAxis: Axis, targets: ReadonlySet<string> | null): { count: number; distance: number | null } {
  const { grid, width, planeSize, cells } = board
  if (!isInBounds(start, grid)) return { count: 0, distance: null }
  const startSlot = slotOf(board, start, startAxis)
  if (cells[startSlot] === BLOCKED) return { count: 0, distance: null }

  // Taken and reached cells are one mark, so a step is one read.
  const mark = cells.slice()
  // The targets by cell, for the steps that aren't plain: what's on those is in another plane.
  let targetCells: Set<number> | null = null
  if (targets) {
    targetCells = new Set()
    for (const key of targets) {
      if (!readKey(key, grid.cols, grid.rows) || read.level !== 0) continue
      const index = indexOf(read.x, read.y, width)
      targetCells.add(index)
      if (mark[index] === FREE) mark[index] = TARGET
    }
    if (targetCells.has(startSlot % planeSize)) return { count: 1, distance: 0 }
  }

  // A capped walk finds at most three past its cap (the last cell it takes in can add four).
  const queue = new Int32Array(Math.max(1, Math.min(mark.length, Math.ceil(maxCount) + 4)))
  mark[startSlot] = BLOCKED
  queue[0] = startSlot
  let length = 1
  let head = 0
  // The steps to the cell being taken in, and where in the queue the cells one further start.
  let steps = 0
  let furtherFrom = 1

  while (head < length && length < maxCount) {
    if (head === furtherFrom) {
      steps++
      furtherFrom = length
    }
    const slot = queue[head++]
    let next = 0
    let kind = FREE
    // Up, down, left and right (@tastic/grid's ALL_DIRECTIONS order, which decides which cells a
    // capped walk counts), written out rather than looped: a plain step is the whole of the CPU's
    // work.
    if (slot < planeSize) {
      next = slot - width
      kind = mark[next]
      if (kind === FREE) {
        mark[next] = BLOCKED
        queue[length++] = next
      } else if (kind !== BLOCKED) {
        next = land(board, mark, targetCells, next, 'v')
        if (next === FOUND) return { count: length, distance: steps + 1 }
        if (next !== NOWHERE) {
          mark[next] = BLOCKED
          queue[length++] = next
        }
      }
      next = slot + width
      kind = mark[next]
      if (kind === FREE) {
        mark[next] = BLOCKED
        queue[length++] = next
      } else if (kind !== BLOCKED) {
        next = land(board, mark, targetCells, next, 'v')
        if (next === FOUND) return { count: length, distance: steps + 1 }
        if (next !== NOWHERE) {
          mark[next] = BLOCKED
          queue[length++] = next
        }
      }
      next = slot - 1
      kind = mark[next]
      if (kind === FREE) {
        mark[next] = BLOCKED
        queue[length++] = next
      } else if (kind !== BLOCKED) {
        next = land(board, mark, targetCells, next, 'h')
        if (next === FOUND) return { count: length, distance: steps + 1 }
        if (next !== NOWHERE) {
          mark[next] = BLOCKED
          queue[length++] = next
        }
      }
      next = slot + 1
      kind = mark[next]
      if (kind === FREE) {
        mark[next] = BLOCKED
        queue[length++] = next
      } else if (kind !== BLOCKED) {
        next = land(board, mark, targetCells, next, 'h')
        if (next === FOUND) return { count: length, distance: steps + 1 }
        if (next !== NOWHERE) {
          mark[next] = BLOCKED
          queue[length++] = next
        }
      }
      continue
    }
    // A portal's cell, all four ways too, or the crossing's, straight on along its level.
    const plane = (slot - (slot % planeSize)) / planeSize
    const index = slot % planeSize
    const lastWay = plane === V_PLANE ? 1 : 3
    for (let way = plane === H_PLANE ? 2 : 0; way <= lastWay; way++) {
      next = way === 0 ? index - width : way === 1 ? index + width : way === 2 ? index - 1 : index + 1
      kind = mark[next]
      if (kind === BLOCKED) continue
      if (kind !== FREE) next = land(board, mark, targetCells, next, way < 2 ? 'v' : 'h')
      if (next === FOUND) return { count: length, distance: steps + 1 }
      if (next === NOWHERE) continue
      mark[next] = BLOCKED
      queue[length++] = next
    }
  }
  return { count: length, distance: null }
}

// countFrom and distanceFrom on a board read for the one search.
export function countReachableCells(start: GridCell, grid: GridSize, occupied: ReadonlySet<string>, maxCount: number = Infinity, portals: ReadonlyMap<string, GridCell> = new Map(), wrapEdges: boolean = false, overpass: Overpass | null = null, startAxis: Axis = 'v'): number {
  return countFrom(makeSearchBoard(grid, occupied, portals, wrapEdges, overpass), start, maxCount, startAxis)
}

export function distanceToNearestTarget(start: GridCell, grid: GridSize, occupied: ReadonlySet<string>, targets: ReadonlySet<string>, maxCount: number = Infinity, portals: ReadonlyMap<string, GridCell> = new Map(), wrapEdges: boolean = false, overpass: Overpass | null = null, startAxis: Axis = 'v'): number | null {
  return distanceFrom(makeSearchBoard(grid, occupied, portals, wrapEdges, overpass), start, targets, maxCount, startAxis)
}
