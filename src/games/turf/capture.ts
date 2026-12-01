import type { GridCell, GridSize } from '@tastic/grid'

import type { Player } from '@/shared/match/types'

// The cells a seat claims when its trail gets back to its ground: the trail itself, plus every cell
// the trail and the seat's ground together close off from the board's edge. Found by filling in from
// the edge with the seat's ground and trail as walls; whatever the fill can't reach is enclosed. Anyone
// else's ground is no wall, so whatever of it is enclosed is claimed too. Returns cell indices
// (y * cols + x), never including a cell the seat already owns.
//
// Trails only ever step up, down, left or right, so a closed loop is a 4-connected wall and a fill
// that also only moves up, down, left or right can't slip through it at a corner.
//
// Everything past the box round the seat's ground and trail is outside, with no wall between it and the
// board's edge, so the fill stays in that box (and a cell round it), in from its sides: most of a
// board was filled for nothing while a seat's ground was small.
export function claimedCells(owner: Uint8Array, grid: GridSize, seat: Player, trail: readonly GridCell[]): number[] {
  const { cols, rows } = grid
  let left = cols
  let right = -1
  let top = rows
  let bottom = -1
  const reachBox = (x: number, y: number) => {
    if (x < left) left = x
    if (x > right) right = x
    if (y < top) top = y
    if (y > bottom) bottom = y
  }
  for (let y = 0, i = 0; y < rows; y++) for (let x = 0; x < cols; x++, i++) if (owner[i] === seat) reachBox(x, y)
  for (const { x, y } of trail) reachBox(x, y)
  if (right < 0) return []
  left = Math.max(0, left - 1)
  top = Math.max(0, top - 1)
  right = Math.min(cols - 1, right + 1)
  bottom = Math.min(rows - 1, bottom + 1)

  // The box with a closed cell all round it, so a step out of it lands on one. 0 is still to reach, 1
  // a wall or the cells round the box, 2 reached from the sides.
  const width = right - left + 3
  const height = bottom - top + 3
  const box = new Uint8Array(width * height).fill(1)
  for (let y = top; y <= bottom; y++) {
    let b = (y - top + 1) * width + 1
    for (let x = left, i = y * cols + left; x <= right; x++, i++, b++) if (owner[i] !== seat) box[b] = 0
  }
  for (const { x, y } of trail) box[(y - top + 1) * width + x - left + 1] = 1

  const queue = new Int32Array(width * height)
  let tail = 0
  const reach = (b: number) => {
    if (box[b] !== 0) return
    box[b] = 2
    queue[tail++] = b
  }
  for (let b = 1; b < width - 1; b++) {
    reach(width + b)
    reach((height - 2) * width + b)
  }
  for (let row = 1; row < height - 1; row++) {
    reach(row * width + 1)
    reach(row * width + width - 2)
  }
  for (let head = 0; head < tail; head++) {
    const b = queue[head]
    if (box[b - 1] === 0) {
      box[b - 1] = 2
      queue[tail++] = b - 1
    }
    if (box[b + 1] === 0) {
      box[b + 1] = 2
      queue[tail++] = b + 1
    }
    if (box[b - width] === 0) {
      box[b - width] = 2
      queue[tail++] = b - width
    }
    if (box[b + width] === 0) {
      box[b + width] = 2
      queue[tail++] = b + width
    }
  }

  const claimed: number[] = []
  for (let y = top; y <= bottom; y++) {
    let b = (y - top + 1) * width + 1
    for (let x = left, i = y * cols + left; x <= right; x++, i++, b++) if (box[b] !== 2 && owner[i] !== seat) claimed.push(i)
  }
  return claimed
}
