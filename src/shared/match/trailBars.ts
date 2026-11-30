import { PaintStyle, type SkCanvas, Skia, type SkPath, StrokeCap } from '@shopify/react-native-skia'
import type { GridCell } from '@tastic/grid'

import { leadingRuns } from './trailPath'

// A rider's trail as straight bars, kept on the UI thread and drawn there (Trap, Turf). Import it only from a
// board file: it pulls in Skia, which on web has to wait for CanvasKit (see the boards' host pairs).
//
// Two things about it are for slower phones (CLAUDE.md, "Android performance on the LG Stylo 6"). A
// step only sends what changed, the cells it added and how many it took off the back, so a board's
// Skia tree isn't rendered again for it: Skia re-records the whole board each time it is, reading
// every animated value on it back from the UI thread, and the JS thread spent nearly half of a Trap
// round waiting to. And an opaque trail's bars are each drawn as a rounded rectangle, which every GPU
// draws itself (drawTrail): a trail stroked as one path covers most of the board, and a GPU that can't
// anti-alias paths (the Stylo's) has Skia rasterize all of that on the CPU. A see-through trail (Turf's)
// still is one path, since its bars would be twice as strong where they overlap (trailBarsPath).

export interface TrailBars {
  // The trail behind its front as bars, oldest first: four numbers each, the cells they run from and
  // to. Bars that meet at a corner share its cell. A step that isn't to a neighbor (a gate, a wrap
  // round the edge) starts a new bar that doesn't touch the one before.
  bars: number[]
  // The trail's newest cells, two numbers each, oldest first, the head last: drawn live, as far as
  // the gliding head has got. The first is the cell the last bar ends on.
  lead: number[]
}

// Moves the front's oldest cell into the bars, up to the one after it.
function settleOne({ bars, lead }: TrailBars): void {
  'worklet'
  const [ax, ay, bx, by] = lead
  if (bars.length === 0) bars.push(ax, ay, ax, ay)
  const at = bars.length - 4
  const neighbors = Math.abs(bx - ax) + Math.abs(by - ay) === 1
  const single = bars[at] === ax && bars[at + 1] === ay
  const straightOn = bars[at] === bars[at + 2] ? ax === bx : ay === by
  if (!neighbors) bars.push(bx, by, bx, by)
  else if (single || straightOn) {
    bars[at + 2] = bx
    bars[at + 3] = by
  } else bars.push(ax, ay, bx, by)
  lead.splice(0, 2)
}

// Takes the trail's oldest cell off, never its head.
function dropOne({ bars, lead }: TrailBars): void {
  'worklet'
  if (bars.length === 0) {
    if (lead.length > 2) lead.splice(0, 2)
    return
  }
  const [x0, y0, x1, y1] = bars
  if (x0 === x1 && y0 === y1) {
    // A cell on its own between two jumps, or the last before the front, which has it too.
    bars.splice(0, 4)
    if (bars.length === 0 && lead.length > 2) lead.splice(0, 2)
    return
  }
  bars[0] = x0 + Math.sign(x1 - x0)
  bars[1] = y0 + Math.sign(y1 - y0)
  const done = bars[0] === x1 && bars[1] === y1
  // What's left is the corner's cell, which the next bar (or the front) starts on.
  if (done && (bars.length === 4 || (bars[4] === x1 && bars[5] === y1))) bars.splice(0, 4)
}

// A whole trail (flat, oldest first), with its newest `front` cells left to be drawn live.
export function trailBarsOf(cells: readonly number[], front: number): TrailBars {
  'worklet'
  const trail: TrailBars = { bars: [], lead: cells.slice() }
  while (trail.lead.length > 2 && trail.lead.length / 2 > front) settleOne(trail)
  return trail
}

// The trail a step on: `dropped` cells off its back and `added` (flat) onto its front, changed in
// place, with its newest `front` cells left to be drawn live.
export function changeTrailBars(trail: TrailBars, dropped: number, added: readonly number[], front: number): TrailBars {
  'worklet'
  for (const n of added) trail.lead.push(n)
  for (let i = 0; i < dropped; i++) dropOne(trail)
  while (trail.lead.length > 2 && trail.lead.length / 2 > front) settleOne(trail)
  return trail
}

// What changed between a trail as it was drawn last and as it is now: how many cells came off its back
// and which were added (flat), or null when the one isn't the other carried on (a new round, a trail
// just started or just claimed).
export function trailChange(before: readonly GridCell[], after: readonly GridCell[]): { dropped: number; added: number[] } | null {
  const same = (a: GridCell, b: GridCell) => a.x === b.x && a.y === b.y
  if (before.length === 0 || after.length === 0) return null
  const dropped = before.findIndex((cell) => same(cell, after[0]))
  if (dropped === -1) return null
  const addedCount = after.length - (before.length - dropped)
  if (addedCount < 0 || !same(before[before.length - 1], after[after.length - 1 - addedCount])) return null
  return { dropped, added: flatCells(after.slice(after.length - addedCount)) }
}

export function flatCells(cells: readonly GridCell[]): number[] {
  const flat: number[] = []
  for (const { x, y } of cells) flat.push(x, y)
  return flat
}

// The front's cells as leadingRuns takes them.
export function leadCells({ lead }: TrailBars): { x: number; y: number }[] {
  'worklet'
  const cells: { x: number; y: number }[] = []
  for (let i = 0; i < lead.length; i += 2) cells.push({ x: lead[i], y: lead[i + 1] })
  return cells
}

export interface TrailLook {
  cellPx: number
  // The trail's width, in px.
  width: number
  color: string
  // Only the pieces running this way (what rides over the Overpass's deck), or null for all of it.
  along: 'h' | 'v' | null
}

// Draws the trail: the bars, then the front through its cells as far as the head at (x, y) has got and
// on to it (leadingRuns), the oldest end from the tail at (tailX, tailY), which creeps from the
// trail's oldest cell toward the next.
export function drawTrail(canvas: SkCanvas, trail: TrailBars, x: number, y: number, tailX: number, tailY: number, { cellPx, width, color, along }: TrailLook): void {
  'worklet'
  const half = width / 2
  const paint = Skia.Paint()
  paint.setAntiAlias(true)
  paint.setColor(Skia.Color(color))
  const piece = (ax: number, ay: number, bx: number, by: number) => {
    const dx = Math.abs(bx - ax)
    const dy = Math.abs(by - ay)
    if (along !== null && (along === 'h' ? dy > 0.01 || dx === 0 : dx > 0.01 || dy === 0)) return
    if (dx > 0.01 && dy > 0.01) {
      // Off the grid's lines for a moment: a tail still on its way round a corner.
      const stroke = paint.copy()
      stroke.setStyle(PaintStyle.Stroke)
      stroke.setStrokeWidth(width)
      stroke.setStrokeCap(StrokeCap.Round)
      canvas.drawLine(ax, ay, bx, by, stroke)
      return
    }
    canvas.drawRRect({ rect: { x: Math.min(ax, bx) - half, y: Math.min(ay, by) - half, width: dx + width, height: dy + width }, rx: half, ry: half }, paint)
  }
  const px = (cell: number) => cell * cellPx + cellPx / 2

  const { bars } = trail
  for (let i = 0; i < bars.length; i += 4) {
    const x0 = bars[i]
    const y0 = bars[i + 1]
    const x1 = bars[i + 2]
    const y1 = bars[i + 3]
    if (x0 === x1 && y0 === y1) continue
    if (i > 0) {
      piece(px(x0), px(y0), px(x1), px(y1))
      continue
    }
    // The oldest bar from the tail to the cell after the trail's oldest, then on.
    const nextX = px(x0 + Math.sign(x1 - x0))
    const nextY = px(y0 + Math.sign(y1 - y0))
    piece(tailX, tailY, nextX, nextY)
    piece(nextX, nextY, px(x1), px(y1))
  }
  const runs = leadingRuns(leadCells(trail), x, y, cellPx)
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r]
    for (let i = 1; i < run.length; i++) {
      const fromTail = r === 0 && i === 1 && bars.length === 0
      piece(fromTail ? tailX : run[i - 1].x, fromTail ? tailY : run[i - 1].y, run[i].x, run[i].y)
    }
  }
}

// The trail as one path through its cells, as far as the head at (x, y) has got and on to it, for a
// see-through one, stroked with round caps and joins. A new piece wherever the rider jumped.
export function trailBarsPath(trail: TrailBars, x: number, y: number, cellPx: number): SkPath {
  'worklet'
  const path = Skia.PathBuilder.Make()
  const px = (cell: number) => cell * cellPx + cellPx / 2
  const { bars } = trail
  for (let i = 0; i < bars.length; i += 4) {
    const follows = i > 0 && bars[i] === bars[i - 2] && bars[i + 1] === bars[i - 1]
    if (!follows) path.moveTo(px(bars[i]), px(bars[i + 1]))
    path.lineTo(px(bars[i + 2]), px(bars[i + 3]))
  }
  const runs = leadingRuns(leadCells(trail), x, y, cellPx)
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r]
    // The front carries straight on from the last bar, which ends on its first cell.
    for (let i = r === 0 && bars.length > 0 ? 1 : 0; i < run.length; i++) {
      if (i > 0) path.lineTo(run[i].x, run[i].y)
      else path.moveTo(run[i].x, run[i].y)
    }
  }
  return path.detach()
}
