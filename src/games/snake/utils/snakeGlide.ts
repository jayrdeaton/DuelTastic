import type { Direction, GridCell } from '@/games/snake/types'
import { clockAdvance, clockStep, type GlideClock, glideTravelMs } from '@/shared/match/glideClock'

// A snake's glide from commit to commit, kept on the UI thread and moved on once a frame. The steps it's
// still to glide through are queued and it plays them one after another at its own pace, drawn a little
// behind the latest (the shared glide clock's lag, as the other games' riders are), so a step landing
// late finds it still on its way and one landing early waits its turn. Until 2026-11-30 each step started
// a glide of its own in place of the one before: a late step left the snake standing on its last cell,
// and an early one cut the glide short and jumped it to the end (CLAUDE.md, "Android performance on the
// LG Stylo 6").

// A commit to glide through: the body as it was and as it is then, the heading, and how long the glide
// takes at the snake's own pace (a commit that caught up several ticks takes as many intervals).
export interface SnakeStep {
  prev: GridCell[]
  curr: GridCell[]
  direction: Direction
  ms: number
}

export interface SnakeGlide extends GlideClock {
  // The glide under way first, or the last one played (or none, for a snake standing still), then those
  // to come.
  steps: SnakeStep[]
  // How far into the first it is, in ms at the snake's pace.
  at: number
}

// A snake standing still.
export function restingSnake(body: GridCell[], direction: Direction): SnakeGlide {
  'worklet'
  return { steps: [{ prev: body, curr: body, direction, ms: 0 }], at: 0, stepMs: 0, sinceStep: 0, jitterMs: 0 }
}

// Its body as of the latest step.
export function latestBody({ steps }: SnakeGlide): GridCell[] {
  'worklet'
  return steps[steps.length - 1].curr
}

// The glide with a commit queued after the steps it's still to play.
export function queueSnakeStep(glide: SnakeGlide, body: GridCell[], direction: Direction, ms: number): SnakeGlide {
  'worklet'
  const step: SnakeStep = { prev: latestBody(glide), curr: body, direction, ms }
  const resting = glide.steps.length === 1 && glide.at >= glide.steps[0].ms
  return { ...clockStep(glide, ms, true), steps: resting ? [step] : [...glide.steps, step], at: resting ? 0 : glide.at }
}

// The glide with its latest step's heading changed.
export function turnSnake(glide: SnakeGlide, direction: Direction): SnakeGlide {
  'worklet'
  const last = glide.steps.length - 1
  return { ...glide, steps: glide.steps.map((step, i) => (i === last ? { ...step, direction } : step)) }
}

// The glide `dt` ms on.
export function advanceSnake(glide: SnakeGlide, dt: number): SnakeGlide {
  'worklet'
  let { steps, at } = glide
  const clock = clockAdvance(glide, dt)
  let left = -at
  for (const { ms } of steps) left += ms
  if (left > 0) {
    at += glideTravelMs(glide, left, dt)
    while (at >= steps[0].ms && steps.length > 1) {
      at -= steps[0].ms
      steps = steps.slice(1)
    }
    at = Math.min(at, steps[0].ms)
  }
  return { ...clock, steps, at }
}

// How far through the glide under way it is, 0 to 1.
export function snakeProgress({ steps, at }: SnakeGlide): number {
  'worklet'
  return steps[0].ms > 0 ? at / steps[0].ms : 1
}
