// Each snake is recorded into one picture a frame by drawSnake (SnakeBoardCanvas.tsx), in place of a
// component and three derived values per body segment that all ran every frame (CLAUDE.md, "Android
// performance on the LG Stylo 6"). These pin that drawSnake draws what those components did, in
// the same order, and that the board doesn't go back to per-segment mappers.
import { readFileSync } from 'fs'
import { join } from 'path'

import { BODY_SEGMENTS, bodyChange, bodySegmentCount, COARSE_BODY_SEGMENTS, drawSnake, glidePath, type SnakeLook, type SnakeMetrics, type SnakeMotion, wrapEcho } from '@/games/snake/components/SnakeBoardCanvas'

// A small stand-in for Skia: colors keep their name, paths record their commands, and a paint keeps
// its state so the recording canvas below can say what each draw used.
jest.mock('@shopify/react-native-skia', () => {
  const inert: object = new Proxy(function () {}, { get: (_t, prop) => (prop === 'then' ? undefined : inert), apply: () => inert, construct: () => inert })
  const builder = () => {
    const ops: string[] = []
    const b = {
      moveTo: (x: number, y: number) => (ops.push(`M${x},${y}`), b),
      lineTo: (x: number, y: number) => (ops.push(`L${x},${y}`), b),
      cubicTo: () => (ops.push('C'), b),
      close: () => (ops.push('Z'), b),
      detach: () => ({ ops })
    }
    return b
  }
  const paint = () => {
    const p = {
      color: '',
      alpha: 1,
      style: 'fill',
      width: 0,
      cap: 'butt',
      setColor: (c: { name: string }) => ((p.color = c.name), (p.alpha = 1)),
      getAlphaf: () => p.alpha,
      setAlphaf: (a: number) => (p.alpha = a),
      setStyle: (s: string) => (p.style = s),
      setStrokeWidth: (w: number) => (p.width = w),
      setStrokeCap: (c: string) => (p.cap = c),
      setStrokeJoin: () => undefined
    }
    return p
  }
  const known: Record<string, unknown> = {
    __esModule: true,
    Skia: { Color: (name: string) => ({ name }), Paint: paint, PathBuilder: { Make: builder }, XYWHRect: (x: number, y: number, width: number, height: number) => ({ x, y, width, height }) },
    PaintStyle: { Fill: 'fill', Stroke: 'stroke' },
    StrokeCap: { Butt: 'butt', Round: 'round', Square: 'square' },
    StrokeJoin: { Miter: 'miter', Round: 'round', Bevel: 'bevel' }
  }
  return new Proxy(known, { get: (target, prop: string) => (prop in target ? target[prop] : inert) })
})

interface Draw {
  kind: 'path' | 'circle'
  color: string
  alpha: number
  style: string
  width: number
  cap: string
  ops?: string[]
  r?: number
}

function recordingCanvas() {
  const draws: Draw[] = []
  type P = { color: string; alpha: number; style: string; width: number; cap: string }
  const canvas = {
    drawPath: (path: { ops: string[] }, p: P) => draws.push({ kind: 'path', color: p.color, alpha: p.alpha, style: p.style, width: p.width, cap: p.cap, ops: path.ops }),
    drawCircle: (_x: number, _y: number, r: number, p: P) => draws.push({ kind: 'circle', color: p.color, alpha: p.alpha, style: p.style, width: p.width, cap: p.cap, r })
  }
  return { canvas, draws }
}

// A straight snake, 12 cells long, tail at the bottom, heading up.
const body = Array.from({ length: 12 }, (_, i) => ({ x: 5, y: 20 - i }))
const metrics: SnakeMetrics = { cellPx: 10, cols: 30, rows: 40, portals: [], frequency: (2 * Math.PI) / 30, amplitude: 2, rampLength: 30, bandPx: 20 }
const BODY_SEGMENT_COUNT = bodySegmentCount(BODY_SEGMENTS)
const look: SnakeLook = { color: 'snake', fillColor: 'fill', accentColor: 'accent', alive: true, speedRingColor: null, controlRingColor: null, shieldRingColor: null }
const motion: SnakeMotion = { prevBody: body, currBody: body, direction: 'up', progress: 1, wavePhase: 0, deathProgress: 0, headScale: 1, tongueProgress: 0, segments: BODY_SEGMENTS }

function draw(lookPatch: Partial<SnakeLook> = {}, motionPatch: Partial<SnakeMotion> = {}) {
  const { canvas, draws } = recordingCanvas()
  drawSnake(canvas as never, { ...look, ...lookPatch }, { ...motion, ...motionPatch }, metrics)
  return draws
}

describe('drawSnake', () => {
  it('draws the outline, fill and belly-stripe layers, then the head, its badge and the eyes', () => {
    const draws = draw()
    const n = BODY_SEGMENT_COUNT
    const colors = draws.map((d) => d.color)
    // Each layer's segments, then the growth stub's outline and fill, then the stripe's stub.
    expect(colors.slice(0, n)).toEqual(Array(n).fill('snake'))
    expect(colors.slice(n, 2 * n)).toEqual(Array(n).fill('fill'))
    expect(colors.slice(2 * n, 2 * n + 2)).toEqual(['snake', 'fill'])
    expect(colors.slice(2 * n + 2, 3 * n + 3)).toEqual(Array(n + 1).fill('accent'))
    expect(draws.slice(0, 3 * n + 3).every((d) => d.kind === 'path' && d.style === 'stroke' && d.cap === 'round')).toBe(true)
    // The head and its badge are fills, then each eye a black dot ringed in the snake's color.
    const head = draws.slice(3 * n + 3)
    expect(head.map((d) => [d.kind, d.color, d.style])).toEqual([
      ['path', 'snake', 'fill'],
      ['path', 'accent', 'fill'],
      ['circle', '#000000', 'fill'],
      ['circle', 'snake', 'stroke'],
      ['circle', '#000000', 'fill'],
      ['circle', 'snake', 'stroke']
    ])
    expect(head[1].alpha).toBeCloseTo(0.9)
  })

  it('draws the stripe at a fifth of the fill and 0.9 opacity, inside the outline', () => {
    const draws = draw()
    const n = BODY_SEGMENT_COUNT
    for (let i = 0; i < n; i++) {
      expect(draws[n + i].width).toBeLessThanOrEqual(draws[i].width)
      expect(draws[2 * n + 2 + i].width).toBeCloseTo(draws[n + i].width * 0.2)
      expect(draws[2 * n + 2 + i].alpha).toBeCloseTo(0.9)
    }
  })

  it('fades a dead snake from the tail and swaps its eyes for an X', () => {
    const alive = draw()
    const dead = draw({ alive: false }, { deathProgress: 0.5 })
    // Half the body is gone (its pieces skipped), the rest still drawn.
    const outline = dead.filter((d) => d.color === 'snake' && d.kind === 'path' && d.style === 'stroke')
    expect(outline.length).toBeLessThan(alive.filter((d) => d.color === 'snake' && d.kind === 'path' && d.style === 'stroke').length)
    expect(outline.length).toBeGreaterThan(0)
    // No eye dots or tongue: the X, stroked in black at the head's opacity.
    expect(dead.some((d) => d.kind === 'circle')).toBe(false)
    const x = dead[dead.length - 1]
    expect([x.kind, x.color, x.style, x.cap]).toEqual(['path', '#000000', 'stroke', 'round'])
    expect(x.ops?.filter((op) => op.startsWith('M'))).toHaveLength(4)
  })

  it('draws nothing more once the fade has passed the head', () => {
    expect(draw({ alive: false }, { deathProgress: 2 })).toHaveLength(0)
  })

  it('draws the tongue mid-flick and the effect rings last, each a little further out', () => {
    const draws = draw({ speedRingColor: 'speed', shieldRingColor: 'shield' }, { tongueProgress: 1, headScale: 0.5 })
    const tongue = draws[draws.length - 3]
    expect([tongue.color, tongue.style, tongue.cap]).toEqual(['#FF4D6D', 'stroke', 'round'])
    const rings = draws.slice(-2)
    expect(rings.map((d) => [d.kind, d.color, d.style, d.width])).toEqual([
      ['circle', 'speed', 'stroke', 2],
      ['circle', 'shield', 'stroke', 2]
    ])
    // headScale 0.5 on 10px cells: 0.95 and 1.35 of a 5px head.
    expect(rings[0].r).toBeCloseTo(4.75)
    expect(rings[1].r).toBeCloseTo(6.75)
  })
})

// A party's snakes are cut into about half as many segments on a device that's slow to draw them: four
// were too much for an LG Stylo 6 (CLAUDE.md, "Four riders on the LG Stylo 6").
describe('how finely a snake is cut', () => {
  const outlineOf = (draws: Draw[], count: number) => draws.slice(0, count)
  const pointsOf = (d: Draw) => (d.ops ?? []).map((op) => op.slice(1).split(',').map(Number))

  it('is 35 segments, or 18', () => {
    expect([BODY_SEGMENTS, COARSE_BODY_SEGMENTS].map(bodySegmentCount)).toEqual([35, 18])
  })

  it('draws a coarse one in 18 strokes a layer', () => {
    const colors = draw({}, { segments: COARSE_BODY_SEGMENTS }).map((d) => d.color)
    expect(colors.slice(0, 18)).toEqual(Array(18).fill('snake'))
    expect(colors.slice(18, 36)).toEqual(Array(18).fill('fill'))
    expect(colors.slice(36, 38)).toEqual(['snake', 'fill'])
    expect(colors.slice(38, 57)).toEqual(Array(19).fill('accent'))
    // Then the head, its badge and the eyes, as for anyone.
    expect(draw({}, { segments: COARSE_BODY_SEGMENTS }).slice(57)).toEqual(draw().slice(3 * BODY_SEGMENT_COUNT + 3))
  })

  // Long, and a newly hatched one whose tapers meet with nothing between; whole, mid-step and growing.
  it.each([
    ['a long snake', body, body, 1],
    ['a long snake mid-step', body.slice(0, -1), body.slice(1), 0.5],
    ['a growing snake', body.slice(0, -1), body, 0.5],
    ['a new snake', body.slice(0, 3), body.slice(0, 3), 1]
  ])('covers %s from its tail to its neck with no gap, thick where the finer cut is', (_, prevBody, currBody, progress) => {
    const at = (count: number, segments: SnakeMotion['segments']) => outlineOf(draw({}, { prevBody, currBody, progress, segments }), count)
    const coarse = at(18, COARSE_BODY_SEGMENTS)
    const fine = at(35, BODY_SEGMENTS)
    const paths = coarse.map(pointsOf)
    expect(paths[0][0]).toEqual(pointsOf(fine[0])[0])
    expect(paths[17].at(-1)).toEqual(pointsOf(fine[34]).at(-1))
    for (let i = 1; i < paths.length; i++) {
      // Each starts on a point of the one before, and steps in thickness little enough to read as a taper:
      // the snake at its thickest is 5.8 of a 10px cell.
      expect(paths[i - 1]).toContainEqual(paths[i][0])
      expect(Math.abs(coarse[i].width - coarse[i - 1].width)).toBeLessThan(0.75)
    }
    expect(Math.max(...coarse.map((d) => d.width))).toBeCloseTo(Math.max(...fine.map((d) => d.width)), 0)
  })

  it('fades a dead one from the tail just the same', () => {
    const dead = draw({ alive: false }, { deathProgress: 0.5, segments: COARSE_BODY_SEGMENTS })
    const outline = dead.filter((d) => d.color === 'snake' && d.kind === 'path' && d.style === 'stroke')
    expect(outline.length).toBeGreaterThan(0)
    expect(outline.length).toBeLessThan(19)
    expect(draw({ alive: false }, { deathProgress: 2, segments: COARSE_BODY_SEGMENTS })).toHaveLength(0)
  })
})

// A slow phone's JS thread often commits several ticks at once (useSnakeState catches up to four),
// so a snake can arrive several cells on from where it was drawn.
describe('gliding through a commit', () => {
  const grid = { cols: metrics.cols, rows: metrics.rows }
  const advance = (cells: { x: number; y: number }[], by: number) => [...cells.slice(by), ...Array.from({ length: by }, (_, i) => ({ x: 5, y: cells[cells.length - 1].y - 1 - i }))]

  it('reads one step as one step', () => {
    expect(glidePath(body, advance(body, 1), grid)).toEqual(expect.objectContaining({ steps: 1, tailSteps: 1 }))
  })

  it('reads three steps in one commit as three steps, not a wrap', () => {
    const glide = glidePath(body, advance(body, 3), grid)
    expect(glide).toEqual(expect.objectContaining({ steps: 3, tailSteps: 3 }))
    expect(glide?.path.slice(-3)).toEqual([
      { x: 5, y: 8, s: 12 },
      { x: 5, y: 7, s: 13 },
      { x: 5, y: 6, s: 14 }
    ])
  })

  it('draws them as one connected body with the head halfway along', () => {
    const draws = draw({}, { currBody: advance(body, 3), progress: 0.5 })
    // No body stroke jumps across a gap (a seam is a second moveTo inside a path).
    const strokes = draws.slice(0, 3 * BODY_SEGMENT_COUNT + 3)
    expect(strokes.every((d) => (d.ops ?? []).slice(1).every((op) => !op.startsWith('M')))).toBe(true)
    // The head is a cell and a half on from row 9 (y 80 on 10px cells), its nose 0.74 of a cell ahead.
    const nose = draws[3 * BODY_SEGMENT_COUNT + 3].ops?.[0].slice(1).split(',').map(Number)
    expect(nose?.[0]).toBeCloseTo(55)
    expect(nose?.[1]).toBeCloseTo(80 - 7.4)
  })

  it('still unwraps a step across the edge, so the head slides off it', () => {
    const right = Array.from({ length: 6 }, (_, i) => ({ x: metrics.cols - 6 + i, y: 4 }))
    const wrapped = [...right.slice(1), { x: 0, y: 4 }]
    expect(glidePath(right, wrapped, grid)?.path.at(-1)).toEqual({ x: metrics.cols, y: 4, s: 6 })
  })

  it('slides the tail along with cells trimmed off it', () => {
    // Constrict takes three cells off the tail as the snake steps once.
    expect(glidePath(body, advance(body, 1).slice(3), grid)).toEqual(expect.objectContaining({ steps: 1, tailSteps: 4 }))
  })

  it("draws a body it can't follow where it is", () => {
    expect(glidePath(body, [{ x: 1, y: 1 }], grid)).toBeNull()
  })
})

// A gate sends a snake that steps onto it straight to the other of the pair, so its body has a cell by
// the one and the next on the other. Its head used to be drawn sliding in from the board's corner
// instead, as if it had wrapped round both edges, and the next step turned it through half a circle.
describe('going through a gate', () => {
  const portals = [{ a: { x: 3, y: 10 }, b: { x: 25, y: 30 } }]
  // Going up the column into the gate at (3, 10) and out of the one at (25, 30).
  const before = Array.from({ length: 12 }, (_, i) => ({ x: 3, y: 22 - i }))
  const into = [...before.slice(1), { x: 25, y: 30 }]
  const after = [...into.slice(1), { x: 25, y: 29 }]
  const drawGate = (prevBody: typeof before, currBody: typeof before, progress: number) => {
    const { canvas, draws } = recordingCanvas()
    drawSnake(canvas as never, look, { ...motion, prevBody, currBody, progress }, { ...metrics, portals })
    return draws
  }
  const points = (d: Draw) => (d.ops ?? []).map((op) => ({ kind: op[0], ...(([x, y]) => ({ x, y }))(op.slice(1).split(',').map(Number)) }))
  const nose = (draws: Draw[]) => points(draws[3 * BODY_SEGMENT_COUNT + 3])[0]
  const outline = (draws: Draw[]) => draws.slice(0, BODY_SEGMENT_COUNT).flatMap(points)

  it('slides its head on into it, then on out of the other one, facing the way it is going', () => {
    for (const progress of [0.1, 0.5, 0.9]) {
      // From (3, 11)'s center, at y 115, to the gate's, at 105: its nose 0.74 of a cell ahead.
      expect(nose(drawGate(before, into, progress)).x).toBeCloseTo(35)
      expect(nose(drawGate(before, into, progress)).y).toBeCloseTo(115 - 10 * progress - 7.4)
      expect(nose(drawGate(into, after, progress)).x).toBeCloseTo(255)
      expect(nose(drawGate(into, after, progress)).y).toBeCloseTo(305 - 10 * progress - 7.4)
    }
    // At the end of the step it's on the other one.
    expect(nose(drawGate(before, into, 1)).y).toBeCloseTo(305 - 7.4)
  })

  it('draws the body into the one and out of the other, and nothing between', () => {
    const drawn = outline(drawGate(into, after, 0.5))
    // The wave moves a point up to 2px to the side.
    const near = (x: number, y: number) => drawn.some((at) => Math.hypot(at.x - x, at.y - y) < 2.5)
    expect(near(35, 105)).toBe(true)
    expect(near(255, 305)).toBe(true)
    for (const path of drawGate(into, after, 0.5)
      .slice(0, 3 * BODY_SEGMENT_COUNT)
      .map(points)) {
      path.forEach((at, i) => {
        if (at.kind === 'L') expect(Math.hypot(at.x - path[i - 1].x, at.y - path[i - 1].y)).toBeLessThan(10)
      })
    }
  })

  it('is as long across it, and as thick along it, as on a straight run', () => {
    const straight = (cells: typeof before, by: number) => cells.map((_, i) => ({ x: 3, y: 22 - by - i }))
    const widths = (draws: Draw[]) => draws.slice(0, 3 * BODY_SEGMENT_COUNT).map((d) => d.width)
    for (const progress of [0.25, 0.75]) {
      widths(drawGate(into, after, progress)).forEach((width, i) => expect(width).toBeCloseTo(widths(drawGate(straight(before, 1), straight(before, 2), progress))[i]))
    }
  })

  it('slides its tail into it and then out of the other one', () => {
    const tail = (draws: Draw[]) => outline(draws)[0]
    // Its tail on the cell by the gate, its next cell out of the other.
    const leaving = [{ x: 3, y: 11 }, ...Array.from({ length: 8 }, (_, i) => ({ x: 25, y: 30 - i }))]
    const gone = [...leaving.slice(1), { x: 25, y: 22 }]
    expect(tail(drawGate(leaving, gone, 0.5)).x).toBeCloseTo(35, 0)
    expect(tail(drawGate(leaving, gone, 0.5)).y).toBeCloseTo(110, 0)
    expect(tail(drawGate(gone, [...gone.slice(1), { x: 25, y: 21 }], 0.5)).y).toBeCloseTo(300, 0)
  })

  it('needs no second copy, and takes several cells in one commit', () => {
    expect(wrapEcho(before, into, { cols: 30, rows: 40 }, 10, portals)).toBeNull()
    const three = [...into.slice(2), { x: 25, y: 29 }, { x: 25, y: 28 }]
    expect(wrapEcho(before, three, { cols: 30, rows: 40 }, 10, portals)).toBeNull()
    expect(nose(drawGate(before, three, 1 / 6)).y).toBeCloseTo(110 - 7.4)
    expect(nose(drawGate(before, three, 0.5)).y).toBeCloseTo(300 - 7.4)
  })
})

describe('over a wrapped edge', () => {
  const rows = metrics.rows
  const noseOf = (draws: Draw[]) => draws[3 * BODY_SEGMENT_COUNT + 3].ops?.[0].slice(1).split(',').map(Number) ?? []
  // Going up over the top edge, its head on row `head`.
  const up = (head: number) => Array.from({ length: 6 }, (_, i) => ({ x: 5, y: (head + 5 - i + rows) % rows }))

  it('keeps facing the way it is going on the step after', () => {
    // It used to turn through half a circle over that step.
    for (const progress of [0.1, 0.5]) {
      const [x, y] = noseOf(draw({}, { prevBody: up(rows - 1), currBody: up(rows - 2), progress }))
      expect(x).toBeCloseTo(55)
      expect(y).toBeCloseTo((rows - 1 - progress) * 10 + 5 - 7.4)
    }
  })

  it('slides its tail off the edge, not back across the board', () => {
    // Its tail on row 0 and the rest of it at the bottom.
    const first =
      draw({}, { prevBody: up(rows - 5), currBody: up(rows - 6), progress: 0.5 })[0]
        .ops?.[0].slice(1)
        .split(',')
        .map(Number) ?? []
    expect(first[1]).toBeCloseTo(0, 0)
  })
})

describe('a second copy of a snake crossing an edge', () => {
  const grid = { cols: 30, rows: 40 }
  const up = (head: number, length = 4) => Array.from({ length }, (_, i) => ({ x: 5, y: (head + length - 1 - i + 40) % 40 }))

  it('is drawn a whole board away for as long as the glide crosses one', () => {
    // From row 0 up onto row 39: the glide ends on row -1, so the copy is 40 rows below.
    expect(wrapEcho(up(0), up(39), grid, 10)).toEqual({ dx: 0, dy: 400 })
    // Several cells in one commit, across the edge on the way.
    expect(wrapEcho(up(1), up(39), grid, 10)).toEqual({ dx: 0, dy: 400 })
  })

  it('is not drawn otherwise', () => {
    expect(wrapEcho(up(5), up(4), grid, 10)).toBeNull()
    expect(wrapEcho(up(5), up(3), grid, 10)).toBeNull()
    expect(wrapEcho(up(5), up(5), grid, 10)).toBeNull()
    // A new round's body, nothing to do with the last one's.
    expect(wrapEcho(up(5), [{ x: 20, y: 20 }], grid, 10)).toBeNull()
  })
})

describe('what a step sends', () => {
  const cells = (...pairs: [number, number][]) => pairs.map(([x, y]) => ({ x, y }))
  const applied = (before: { x: number; y: number }[], after: { x: number; y: number }[]) => {
    const { dropped, added } = bodyChange(before, after)
    const body = before.slice(dropped)
    for (let i = 0; i < added.length; i += 2) body.push({ x: added[i], y: added[i + 1] })
    expect(body).toEqual(after)
    return { dropped, added: added.length / 2 }
  }
  const body3 = cells([1, 1], [1, 2], [1, 3])

  it('is the cells added and dropped', () => {
    expect(applied(body3, cells([1, 2], [1, 3], [1, 4]))).toEqual({ dropped: 1, added: 1 })
    expect(applied(body3, cells([1, 1], [1, 2], [1, 3], [1, 4]))).toEqual({ dropped: 0, added: 1 })
    expect(applied(body3, cells([1, 3], [1, 4], [1, 5]))).toEqual({ dropped: 2, added: 2 })
    // A Constrict.
    expect(applied(body3, cells([1, 3]))).toEqual({ dropped: 2, added: 0 })
    expect(applied(body3, body3)).toEqual({ dropped: 0, added: 0 })
    // A new round.
    expect(applied(body3, cells([9, 9], [9, 8], [9, 7]))).toEqual({ dropped: 3, added: 3 })
  })

  it('is right for a body that crosses itself, as one can in a tunnel', () => {
    const loop = cells([2, 2], [3, 2], [3, 3], [2, 3], [2, 2], [2, 1])
    expect(applied(loop, [...loop.slice(1), { x: 2, y: 0 }])).toEqual({ dropped: 1, added: 1 })
    // Its tail's new cell is in it twice, and only the second is where it's got to.
    expect(applied([...loop, { x: 1, y: 1 }], cells([2, 2], [2, 1], [1, 1], [1, 0]))).toEqual({ dropped: 4, added: 1 })
  })
})

describe("the snake board's per-frame work", () => {
  const source = readFileSync(join(__dirname, '..', 'components', 'SnakeBoardCanvas.tsx'), 'utf8')

  it('records each snake into one picture', () => {
    expect(source).toMatch(/createPicture\(\(canvas\) => drawSnake\(/)
    expect(source).toMatch(/<Picture picture=\{picture\} \/>/)
  })

  it('mounts no component or derived value per body segment', () => {
    expect(source).not.toMatch(/BODY_SEGMENT_INDICES|BodySegment\b/)
    // The snake's picture, the food's place and pulse (2) and the game-over flash.
    expect(source.match(/useDerivedValue\(/g)).toHaveLength(5)
  })
})
