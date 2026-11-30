import type { GridSize } from '@tastic/grid'

// Shared by the DuelTastic games' CPUs (Turf's and Tag's); moves to the pack's shared/ with them.

// What a cell is to the fill, one byte each: still to reach, reached or blocked, or still to reach and
// waited for.
const OPEN = 0
const CLOSED = 1
const WANTED = 2

// The fill runs on a board with a spare column, so the cell past the end of a row is the spare one
// before the next (and the cell before a row's start the last row's), and a spare row above and below:
// a step off the board lands on one of those, closed, rather than needing a check. Index
// (y + 1) * (cols + 1) + x.

// Steps from the nearest source cell to every cell, moving up, down, left or right around blocked
// cells; -1 where there's no way through. One fill answers "how far is X" for every cell at once.
//
// With `until`, it stops as soon as it has reached all of those (a blocked one that isn't a source is
// never waited for): their steps are exact, and anything further out than the last of them is -1. What
// the CPUs ask is nearly always about the cells next to a rider, and filling a whole board for that
// was most of what a turn cost: several a turn, thousands of cells each, and on a slower phone's JS
// thread about 10ms a fill (CLAUDE.md, "Android performance on the LG Stylo 6").
export function distanceField(grid: GridSize, sources: Iterable<number>, blocked: Uint8Array, until?: Iterable<number>): Int32Array {
  return fill(grid, sources, blocked, until).field
}

// The whole board's distance field, and the cells it reached: `reached` of them, the kth nearest being
// `cellAt(k)`.
export function distanceOrder(grid: GridSize, source: number, blocked: Uint8Array): { field: Int32Array; reached: number; cellAt: (k: number) => number } {
  const { field, queue, reached } = fill(grid, [source], blocked)
  const width = grid.cols + 1
  // A row is one spare cell longer than the board's, and the first is the spare one above it.
  const cellAt = (k: number) => queue[k] - width - (Math.floor(queue[k] / width) - 1)
  return { field, reached, cellAt }
}

function fill(grid: GridSize, sources: Iterable<number>, blocked: Uint8Array, until?: Iterable<number>): { field: Int32Array; queue: Int32Array; reached: number } {
  const { cols, rows } = grid
  const width = cols + 1
  const size = width * (rows + 2)
  const state = new Uint8Array(size)
  state.fill(CLOSED, 0, width)
  state.fill(CLOSED, size - width, size)
  for (let y = 0; y < rows; y++) {
    const row = (y + 1) * width
    state.set(blocked.subarray(y * cols, (y + 1) * cols), row)
    state[row + cols] = CLOSED
  }
  // A row's blocked cells are 1s already; anything else in there is open.
  const steps = new Int32Array(size).fill(-1)
  const queue = new Int32Array(cols * rows)
  let tail = 0
  const at = (i: number) => {
    const x = i % cols
    return ((i - x) / cols + 1) * width + x
  }
  for (const i of sources) {
    const p = at(i)
    if (steps[p] !== -1) continue
    steps[p] = 0
    state[p] = CLOSED
    queue[tail++] = p
  }
  let waiting = -1
  if (until) {
    waiting = 0
    for (const i of until) {
      const p = at(i)
      if (state[p] !== OPEN) continue
      state[p] = WANTED
      waiting++
    }
  }
  // The steps to the cells next to the one being taken in, and where in the queue those start.
  let d = 1
  let furtherFrom = tail
  for (let head = 0; head < tail && waiting !== 0; head++) {
    if (head === furtherFrom) {
      d++
      furtherFrom = tail
    }
    const p = queue[head]
    let n = p - 1
    let kind = state[n]
    if (kind !== CLOSED) {
      state[n] = CLOSED
      steps[n] = d
      queue[tail++] = n
      if (kind === WANTED && --waiting === 0) break
    }
    n = p + 1
    kind = state[n]
    if (kind !== CLOSED) {
      state[n] = CLOSED
      steps[n] = d
      queue[tail++] = n
      if (kind === WANTED && --waiting === 0) break
    }
    n = p - width
    kind = state[n]
    if (kind !== CLOSED) {
      state[n] = CLOSED
      steps[n] = d
      queue[tail++] = n
      if (kind === WANTED && --waiting === 0) break
    }
    n = p + width
    kind = state[n]
    if (kind !== CLOSED) {
      state[n] = CLOSED
      steps[n] = d
      queue[tail++] = n
      if (kind === WANTED && --waiting === 0) break
    }
  }
  const field = new Int32Array(cols * rows)
  for (let y = 0; y < rows; y++) field.set(steps.subarray((y + 1) * width, (y + 1) * width + cols), y * cols)
  return { field, queue, reached: tail }
}

// Steps from one cell to every other, as distanceField, and for each the ways out of it (a bit each, in
// ALL_DIRECTIONS order: 1 up, 2 down, 4 left, 8 right) that start a shortest path there. So one fill
// answers "how far is it if I go that way first" for all four at once: from the cell next door, one
// step nearer by a way that starts a shortest path and one further by any other (a board's cells are
// like a chessboard's, so never the same). A cell it can't reach, or blocked, is below 0.
export function distanceWays(grid: GridSize, source: number, blocked: Uint8Array): { steps: Int32Array; ways: Uint8Array } {
  const { cols, rows } = grid
  const width = cols + 1
  const size = width * (rows + 2)
  // -1 still to reach, -2 blocked or off the board.
  const steps = new Int32Array(size).fill(-2)
  for (let y = 0; y < rows; y++) steps.fill(-1, (y + 1) * width, (y + 1) * width + cols)
  for (let i = 0; i < blocked.length; i++) {
    if (blocked[i] !== 0) {
      const x = i % cols
      steps[((i - x) / cols + 1) * width + x] = -2
    }
  }
  const ways = new Uint8Array(size)
  const queue = new Int32Array(cols * rows)
  const sx = source % cols
  const start = ((source - sx) / cols + 1) * width + sx
  steps[start] = 0
  let tail = 0
  // The four cells next door, each by its own way.
  const doors = [start - width, start + width, start - 1, start + 1]
  for (let way = 0; way < 4; way++) {
    const n = doors[way]
    if (steps[n] === -2) continue
    steps[n] = 1
    ways[n] = 1 << way
    queue[tail++] = n
  }
  let d = 2
  let furtherFrom = tail
  for (let head = 0; head < tail; head++) {
    if (head === furtherFrom) {
      d++
      furtherFrom = tail
    }
    const p = queue[head]
    const by = ways[p]
    let n = p - width
    let at = steps[n]
    if (at === -1) {
      steps[n] = d
      ways[n] = by
      queue[tail++] = n
    } else if (at === d) ways[n] |= by
    n = p + width
    at = steps[n]
    if (at === -1) {
      steps[n] = d
      ways[n] = by
      queue[tail++] = n
    } else if (at === d) ways[n] |= by
    n = p - 1
    at = steps[n]
    if (at === -1) {
      steps[n] = d
      ways[n] = by
      queue[tail++] = n
    } else if (at === d) ways[n] |= by
    n = p + 1
    at = steps[n]
    if (at === -1) {
      steps[n] = d
      ways[n] = by
      queue[tail++] = n
    } else if (at === d) ways[n] |= by
  }
  const field = new Int32Array(cols * rows)
  const waysField = new Uint8Array(cols * rows)
  for (let y = 0; y < rows; y++) {
    const row = (y + 1) * width
    field.set(steps.subarray(row, row + cols), y * cols)
    waysField.set(ways.subarray(row, row + cols), y * cols)
  }
  return { steps: field, ways: waysField }
}
