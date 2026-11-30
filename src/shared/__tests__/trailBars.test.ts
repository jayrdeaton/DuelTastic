import type { GridCell } from '@tastic/grid'

import { changeTrailBars, drawTrail, flatCells, type TrailBars, trailBarsOf, trailBarsPath, trailChange } from '@/shared/match/trailBars'

// A path is the list of what it was built with.
jest.mock('@shopify/react-native-skia', () => {
  const skia = jest.requireActual('@/__mocks__/@shopify/react-native-skia')
  const builder = () => {
    const ops: string[] = []
    return { moveTo: (x: number, y: number) => ops.push(`M${x},${y}`), lineTo: (x: number, y: number) => ops.push(`L${x},${y}`), detach: () => ops }
  }
  return { __esModule: true, PaintStyle: {}, StrokeCap: {}, Skia: { Paint: skia.Skia.Paint, Color: skia.Skia.Color, PathBuilder: { Make: builder } } }
})

const cells = (...pairs: [number, number][]) => pairs.map(([x, y]) => ({ x, y }))
const key = ({ x, y }: GridCell) => `${x},${y}`

// Every cell the bars and the front cover, in order, each corner's and the front's first once.
function covered({ bars, lead }: TrailBars): string[] {
  const list: string[] = []
  const add = (x: number, y: number) => {
    const k = `${x},${y}`
    if (list[list.length - 1] !== k) list.push(k)
  }
  for (let i = 0; i < bars.length; i += 4) {
    const [x0, y0, x1, y1] = bars.slice(i, i + 4)
    const steps = Math.abs(x1 - x0) + Math.abs(y1 - y0)
    for (let s = 0; s <= steps; s++) add(x0 + Math.sign(x1 - x0) * s, y0 + Math.sign(y1 - y0) * s)
  }
  for (let i = 0; i < lead.length; i += 2) add(lead[i], lead[i + 1])
  return list
}

describe('trailBarsOf', () => {
  it('makes a bar of each straight run, sharing the corner, and leaves the newest cells to be drawn live', () => {
    const trail = cells([2, 9], [2, 8], [2, 7], [3, 7], [4, 7], [5, 7], [5, 6], [5, 5])
    expect(trailBarsOf(flatCells(trail), 3)).toEqual({ bars: [2, 9, 2, 7, 2, 7, 5, 7], lead: [5, 7, 5, 6, 5, 5] })
  })

  it('starts a new bar where the rider came out of a gate', () => {
    const trail = cells([9, 9], [9, 8], [1, 1], [1, 2], [1, 3], [1, 4])
    expect(trailBarsOf(flatCells(trail), 2)).toEqual({ bars: [9, 9, 9, 8, 1, 1, 1, 3], lead: [1, 3, 1, 4] })
  })

  it('is all front while the trail is short', () => {
    expect(trailBarsOf(flatCells(cells([2, 9])), 5)).toEqual({ bars: [], lead: [2, 9] })
    expect(trailBarsOf(flatCells(cells([2, 9], [2, 8])), 5)).toEqual({ bars: [], lead: [2, 9, 2, 8] })
  })
})

describe('changeTrailBars', () => {
  it('carries a straight bar on rather than starting another', () => {
    const trail = trailBarsOf(flatCells(cells([2, 9], [2, 8], [2, 7], [2, 6])), 2)
    expect(changeTrailBars(trail, 0, [2, 5], 2)).toEqual({ bars: [2, 9, 2, 6], lead: [2, 6, 2, 5] })
  })

  it('takes cells off the back, and a bar with them', () => {
    const trail = trailBarsOf(flatCells(cells([2, 9], [2, 8], [2, 7], [3, 7], [4, 7], [5, 7])), 2)
    expect(changeTrailBars(trail, 1, [], 2).bars).toEqual([2, 8, 2, 7, 2, 7, 4, 7])
    expect(changeTrailBars(trail, 1, [], 2).bars).toEqual([2, 7, 4, 7])
  })

  it('never takes the head', () => {
    expect(changeTrailBars(trailBarsOf(flatCells(cells([2, 9], [2, 8])), 5), 9, [], 5)).toEqual({ bars: [], lead: [2, 8] })
  })

  // What the board sends the UI thread, step by step, has to come to the same as the trail itself.
  it('covers exactly the trail through rides with corners, gates, trims and cuts', () => {
    let seed = 11
    const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
    for (let ride = 0; ride < 200; ride++) {
      let trail: GridCell[] = cells([50, 50])
      let way = { x: 0, y: -1 }
      const bars = trailBarsOf(flatCells(trail), 4)
      for (let step = 0; step < 80; step++) {
        const before = trail
        const after = trail.slice()
        // One cell a step, sometimes two to four (Overdrive, a late frame's ticks).
        for (let n = random() < 0.2 ? 2 + Math.floor(random() * 3) : 1; n > 0; n--) {
          if (random() < 0.3) way = random() < 0.5 ? { x: way.y, y: way.x } : { x: -way.y, y: -way.x }
          const head = after[after.length - 1]
          // A gate, now and then: out somewhere that isn't next to it.
          after.push(random() < 0.06 ? { x: head.x + 400 + step * 7, y: head.y + 300 } : { x: head.x + way.x, y: head.y + way.y })
        }
        // A trim, or a cut by Prune.
        const cut = random() < 0.3 ? 1 : random() < 0.05 ? Math.floor(after.length / 2) : 0
        trail = after.slice(Math.min(cut, after.length - 1))
        const change = trailChange(before, trail)
        if (!change) {
          // A cell ridden twice (the way bends back over itself): sent whole instead.
          Object.assign(bars, trailBarsOf(flatCells(trail), 4))
        } else changeTrailBars(bars, change.dropped, change.added, 4 + Math.floor(random() * 4))
        expect(covered(bars)).toEqual(trail.map(key).filter((k, i, all) => k !== all[i - 1]))
        // A bar a straight run, no more.
        const turns = trail.filter((c, i) => i > 1 && (c.x - trail[i - 1].x !== trail[i - 1].x - trail[i - 2].x || c.y - trail[i - 1].y !== trail[i - 1].y - trail[i - 2].y)).length
        expect(bars.bars.length / 4).toBeLessThanOrEqual(2 * turns + 1)
      }
    }
  })
})

describe('trailChange', () => {
  const trail = cells([2, 9], [2, 8], [2, 7])
  it('is what a step added, and how much came off the back', () => {
    expect(trailChange(trail, [...trail, { x: 2, y: 6 }])).toEqual({ dropped: 0, added: [2, 6] })
    expect(trailChange(trail, cells([2, 8], [2, 7], [2, 6], [2, 5]))).toEqual({ dropped: 1, added: [2, 6, 2, 5] })
    expect(trailChange(trail, trail)).toEqual({ dropped: 0, added: [] })
  })

  it('is null for a trail just started, or just claimed', () => {
    expect(trailChange([], trail)).toBeNull()
    expect(trailChange(trail, [])).toBeNull()
  })

  it('is null for a new round’s trail', () => {
    expect(trailChange(trail, cells([5, 5]))).toBeNull()
    expect(trailChange(trail, cells([2, 9]))).toBeNull()
  })

  it('is null rather than wrong when a trail that crosses itself on the Overpass is cut back past the crossing', () => {
    const crossing = cells([5, 9], [5, 8], [5, 7], [6, 7], [6, 8], [5, 8], [4, 8], [3, 8])
    expect(trailChange(crossing, crossing.slice(5))).toBeNull()
  })
})

describe('drawTrail', () => {
  const LOOK = { cellPx: 10, width: 8, color: 'blue', along: null }
  interface Drawn {
    x: number
    y: number
    width: number
    height: number
  }
  function draw(trail: GridCell[], front: number, head: [number, number], tail: [number, number], look: Partial<{ along: 'h' | 'v' | null }> = {}) {
    const drawn: Drawn[] = []
    const lines: number[][] = []
    const canvas = { drawRRect: ({ rect, rx, ry }: { rect: Drawn; rx: number; ry: number }) => (expect([rx, ry]).toEqual([4, 4]), drawn.push(rect)), drawLine: (...args: number[]) => lines.push(args.slice(0, 4)) }
    drawTrail(canvas as never, trailBarsOf(flatCells(trail), front), head[0], head[1], tail[0], tail[1], { ...LOOK, ...look })
    return { drawn, lines }
  }
  // A cell's center is at 10 * cell + 5; a piece from a to b is the box round both, 4 out each way.
  const piece = (ax: number, ay: number, bx: number, by: number): Drawn => ({ x: Math.min(ax, bx) - 4, y: Math.min(ay, by) - 4, width: Math.abs(bx - ax) + 8, height: Math.abs(by - ay) + 8 })

  it('draws the bars, then the front as far as the gliding head', () => {
    // Up the left, then right; the head has only got part way along the last cell.
    const { drawn } = draw(cells([2, 9], [2, 8], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7]), 3, [62, 75], [25, 95])
    expect(drawn).toEqual([piece(25, 95, 25, 85), piece(25, 85, 25, 75), piece(25, 75, 45, 75), piece(45, 75, 55, 75), piece(55, 75, 62, 75)])
  })

  it('never draws ahead of a head that hasn’t reached its newest cells', () => {
    const { drawn } = draw(cells([2, 9], [2, 8], [2, 7], [3, 7], [4, 7]), 4, [25, 78], [25, 95])
    expect(Math.min(...drawn.map((d) => d.y))).toBe(74)
    expect(Math.max(...drawn.map((d) => d.x + d.width))).toBe(29)
  })

  it('starts at the tail as it creeps', () => {
    expect(draw(cells([2, 9], [2, 8], [2, 7], [2, 6], [2, 5]), 2, [25, 55], [25, 91]).drawn[0]).toEqual(piece(25, 91, 25, 85))
    // While the trail is all front, too.
    expect(draw(cells([2, 9], [2, 8], [2, 7]), 5, [25, 75], [25, 91]).drawn[0]).toEqual(piece(25, 91, 25, 85))
  })

  it('draws a rider still on its starting cell nothing but its head', () => {
    expect(draw(cells([2, 9]), 5, [25, 95], [25, 95]).drawn.every((d) => d.width === 8 && d.height === 8)).toBe(true)
  })

  it('draws nothing across a gate', () => {
    const { drawn, lines } = draw(cells([2, 3], [2, 2], [30, 30], [30, 29], [30, 28], [30, 27]), 2, [305, 275], [25, 35])
    expect(lines).toEqual([])
    expect(Math.max(...drawn.map((d) => Math.max(d.width, d.height)))).toBe(28)
    // Nor on the way out of one, the head still short of the next cell.
    const out = draw(cells([2, 4], [2, 3], [2, 2], [30, 30]), 3, [305, 305], [25, 45])
    expect(Math.max(...out.drawn.map((d) => Math.max(d.width, d.height)))).toBe(18)
  })

  it('draws a tail still on its way round a corner as a line', () => {
    expect(draw(cells([2, 7], [3, 7], [4, 7], [5, 7]), 2, [55, 75], [24, 80]).lines).toEqual([[24, 80, 35, 75]])
  })

  it('draws only the pieces running one way, for what rides over the Overpass', () => {
    const trail = cells([2, 9], [2, 8], [2, 7], [3, 7], [4, 7], [5, 7], [5, 6])
    const across = draw(trail, 3, [55, 65], [25, 95], { along: 'h' }).drawn
    expect(across).toEqual([piece(25, 75, 45, 75), piece(45, 75, 55, 75)])
    const down = draw(trail, 3, [55, 65], [25, 95], { along: 'v' }).drawn
    expect(down).toEqual([piece(25, 95, 25, 85), piece(25, 85, 25, 75), piece(55, 75, 55, 65)])
  })
})

// Turf's trail, see-through, so one path through the same points: never two pieces that overlap.
describe('trailBarsPath', () => {
  const path = (trail: GridCell[], front: number, x: number, y: number) => trailBarsPath(trailBarsOf(flatCells(trail), front), x, y, 10) as unknown as string[]

  it('runs through the corners and on to the gliding head as one piece', () => {
    const trail = cells([2, 9], [2, 8], [2, 7], [3, 7], [4, 7], [5, 7], [6, 7])
    expect(path(trail, 3, 62, 75)).toEqual(['M25,95', 'L25,75', 'L45,75', 'L55,75', 'L62,75'])
  })

  it('stops at a head that hasn’t reached its newest cells', () => {
    expect(path(cells([2, 9], [2, 8], [2, 7], [3, 7], [4, 7]), 4, 25, 78)).toEqual(['M25,95', 'L25,85', 'L25,78'])
  })

  it('starts a new piece where the rider came out of a gate, in the bars or the front', () => {
    expect(path(cells([2, 4], [2, 3], [2, 2], [30, 30], [30, 29], [30, 28]), 2, 305, 285).filter((op) => op.startsWith('M'))).toEqual(['M25,45', 'M305,305'])
    expect(path(cells([2, 4], [2, 3], [2, 2], [30, 30]), 3, 305, 305).filter((op) => op.startsWith('M'))).toEqual(['M25,45', 'M305,305'])
  })

  it('is nothing for a rider on its own ground', () => {
    expect(path([], 5, 25, 25)).toEqual([])
  })
})
