import type { GridCell } from '@/games/snake/types'
import { advanceSnake, latestBody, queueSnakeStep, restingSnake, type SnakeGlide, snakeProgress, turnSnake } from '@/games/snake/utils/snakeGlide'
import { GLIDE_LAG_MS, GLIDE_MAX_LAG_MS, glideLagMs } from '@/shared/match/glideClock'

// A snake three cells long, heading up, its head on row `y`.
const bodyAt = (y: number): GridCell[] => [
  { x: 0, y: y + 2 },
  { x: 0, y: y + 1 },
  { x: 0, y }
]
const START = 3000
// Where its head is drawn: part way from one commit's row to the next.
const headY = (glide: SnakeGlide) => {
  const { prev, curr } = glide.steps[0]
  const from = prev[prev.length - 1].y
  return from + (curr[curr.length - 1].y - from) * snakeProgress(glide)
}

// A snake going straight up a cell a `tickMs`, on frames `frameMs` apart. The round loop plays the ticks
// due on a frame (up to four) and they reach the glide up to `maxDelayFrames` frames later, never out of
// order, from a seeded random; those held back together land as one commit. How far the head was drawn to
// move each frame, in cells, and how far behind the round it was.
function ride(tickMs: number, frameMs: number, maxDelayFrames: number, seconds: number) {
  let seed = 3
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  let glide = restingSnake(bodyAt(START), 'up')
  let due = 0
  let played = 0
  let lastArrival = 0
  const pending: { frame: number; tick: number }[] = []
  let sent = 0
  const moved: number[] = []
  const behindMs: number[] = []
  for (let f = 0; f < Math.round((seconds * 1000) / frameMs); f++) {
    const before = headY(glide)
    glide = advanceSnake(glide, frameMs)
    moved.push(before - headY(glide))
    behindMs.push((headY(glide) - (START - sent)) * tickMs)
    due += frameMs
    if (due >= tickMs) {
      const ticks = Math.floor(due / tickMs)
      due -= ticks * tickMs
      played += ticks
      lastArrival = Math.max(lastArrival, f + Math.floor(random() * (maxDelayFrames + 1)))
      pending.push({ frame: lastArrival, tick: played })
    }
    let commit = sent
    while (pending.length > 0 && pending[0].frame <= f) commit = pending.shift()!.tick
    if (commit > sent) glide = queueSnakeStep(glide, bodyAt(START - commit), 'up', tickMs * (commit - sent))
    sent = commit
  }
  return { moved, behindMs, glide }
}

describe('a snake’s glide', () => {
  // Slow, normal and fast, at 60Hz, 120Hz and on frames as long as a slow phone's.
  describe.each([
    [150, 1000 / 60],
    [117, 1000 / 60],
    [84, 1000 / 60],
    [117, 1000 / 120],
    [84, 1000 / 120]
  ])('at %dms a cell on %dms frames', (tickMs, frameMs) => {
    const { moved, behindMs, glide } = ride(tickMs, frameMs, 0, 4)
    const settled = moved.slice(Math.round(1000 / frameMs))
    const even = frameMs / tickMs

    it('moves the same distance every frame, within a few percent', () => {
      for (const d of settled) {
        expect(d).toBeGreaterThan(even * 0.95)
        expect(d).toBeLessThan(even * 1.05)
      }
    })

    it('stays about GLIDE_LAG_MS behind its steps', () => {
      expect(glideLagMs(glide.jitterMs)).toBe(GLIDE_LAG_MS)
      for (const ms of behindMs.slice(Math.round(1000 / frameMs))) {
        expect(ms).toBeGreaterThan(0)
        expect(ms).toBeLessThan(tickMs + GLIDE_LAG_MS + frameMs + 5)
      }
    })
  })

  describe.each([
    [117, 1000 / 60, 1],
    [117, 1000 / 60, 2],
    [117, 1000 / 60, 3],
    [84, 1000 / 60, 3],
    // An LG Stylo 6: about 30 frames a second, steps landing a frame or so late.
    [117, 34, 1],
    [84, 34, 1]
  ])('at %dms a cell on %dms frames, its steps up to %d frames late', (tickMs, frameMs, late) => {
    const { moved, glide } = ride(tickMs, frameMs, late, 12)
    const settled = moved.slice(Math.round(2000 / frameMs))
    const even = frameMs / tickMs

    it('never stands still or leaps, and seldom slows', () => {
      // A glide started afresh each commit stood still on frames from one frame late, and leapt.
      for (const d of settled) {
        expect(d).toBeGreaterThan(even * 0.3)
        expect(d).toBeLessThan(even * 1.35)
      }
      expect(settled.filter((d) => d < even * 0.85).length / settled.length).toBeLessThan(0.05)
    })

    it('stays further behind its steps to cover them, within GLIDE_MAX_LAG_MS', () => {
      expect(glide.jitterMs).toBeGreaterThan(0)
      expect(glideLagMs(glide.jitterMs)).toBeLessThanOrEqual(GLIDE_MAX_LAG_MS)
    })
  })

  it('plays the steps queued one after another, each from where the last ended', () => {
    let glide = queueSnakeStep(restingSnake(bodyAt(10), 'up'), bodyAt(9), 'up', 100)
    glide = queueSnakeStep(advanceSnake(glide, 60), bodyAt(8), 'up', 100)
    expect(glide.steps).toHaveLength(2)
    let last = headY(glide)
    for (let f = 0; f < 30; f++) {
      glide = advanceSnake(glide, 16)
      expect(last - headY(glide)).toBeGreaterThanOrEqual(0)
      expect(last - headY(glide)).toBeLessThan(0.25)
      last = headY(glide)
    }
    expect(headY(glide)).toBe(8)
  })

  it('stands on its last cell when its steps stop, and sets off again from there', () => {
    let glide = queueSnakeStep(restingSnake(bodyAt(10), 'up'), bodyAt(9), 'up', 100)
    for (let f = 0; f < 40; f++) glide = advanceSnake(glide, 16)
    expect(glide.steps).toHaveLength(1)
    expect(headY(glide)).toBe(9)
    glide = queueSnakeStep(glide, bodyAt(8), 'up', 100)
    // A long wait (a Coldblood, a pause) isn't lateness.
    expect(glide.jitterMs).toBe(0)
    expect(glide.steps).toEqual([{ prev: bodyAt(9), curr: bodyAt(8), direction: 'up', ms: 100 }])
    expect(headY(glide)).toBe(9)
  })

  it('skips ahead after a stalled frame rather than racing to catch up', () => {
    let glide = restingSnake(bodyAt(100), 'up')
    for (let i = 1; i <= 6; i++) glide = queueSnakeStep(glide, bodyAt(100 - i), 'up', 100)
    glide = advanceSnake(glide, 16)
    expect((headY(glide) - 94) * 100).toBeLessThanOrEqual(100 + GLIDE_MAX_LAG_MS)
  })

  it('takes a commit of several ticks at the same pace as one', () => {
    let one = queueSnakeStep(restingSnake(bodyAt(10), 'up'), bodyAt(9), 'up', 100)
    let three = queueSnakeStep(restingSnake(bodyAt(10), 'up'), bodyAt(7), 'up', 300)
    one = advanceSnake(one, 50)
    three = advanceSnake(three, 50)
    expect(headY(three)).toBeCloseTo(headY(one))
  })

  it('keeps the latest body and heading, whatever it is drawing', () => {
    let glide = queueSnakeStep(restingSnake(bodyAt(10), 'up'), bodyAt(9), 'up', 100)
    glide = queueSnakeStep(glide, bodyAt(8), 'up', 100)
    expect(latestBody(glide)).toEqual(bodyAt(8))
    glide = turnSnake(glide, 'left')
    expect(glide.steps.map((step) => step.direction)).toEqual(['up', 'left'])
  })
})
