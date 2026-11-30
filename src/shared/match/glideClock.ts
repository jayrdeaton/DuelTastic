// The time a glide keeps (useRiderGlide's heads, Snake's snakes): how far behind its steps something is
// drawn, and how quickly it makes that up, moved on once a frame on the UI thread.

// How far behind its steps a rider's head is drawn, in ms of its own riding, at the least: a little
// more than a frame at 60Hz, so a step that lands a frame late (the round loops step on frames) finds
// the head still on its way rather than standing on its last cell.
export const GLIDE_LAG_MS = 24

// The most a head is drawn behind its steps. Steps land later than a frame when the JS thread is busy
// (a slower phone: the round's own work, React's render and a garbage collection can hold a step two
// or three frames), so the head measures how late its steps land (GlideClock.jitterMs) and stays that
// much further behind, up to this, rather than reaching its last cell and standing there until the next
// one lands. An iPhone's steps land within a frame, so it stays at GLIDE_LAG_MS.
export const GLIDE_MAX_LAG_MS = 80

// Added to the lateness measured, so a step landing as late as the latest late one still finds the
// head moving.
const GLIDE_JITTER_MARGIN_MS = 8

// A step later than this isn't counted as lateness: the rider stood still on purpose (frozen, dazed,
// the match paused), or the JS thread stalled for longer than any lag would cover.
const GLIDE_MAX_JITTER_SAMPLE_MS = 120

// How quickly the lateness measured wears off once steps land on time again, so one slow moment (a
// garbage collection) doesn't hold the head further back for the rest of the round.
const GLIDE_JITTER_HALF_LIFE_MS = 3000

// How much further behind than its lag a head may fall (a stalled frame, a burst of steps after one)
// before it skips ahead along its way to its lag behind, rather than racing to catch up.
export const GLIDE_MAX_BEHIND_MS = 100

// How quickly a head's pace corrects toward its lag behind its steps: this many ms off changes
// its pace by its whole speed. Slow enough that steps landing a frame early or late change it by a
// few percent at most; it settles within a few steps of a change of speed.
const GLIDE_CORRECTION_MS = 400
const MIN_PACE = 0.5
const MAX_PACE = 2.5

// The longest frame counted: the first frame after a pause or the app coming back moves the head no
// further than this.
export const MAX_FRAME_MS = 100

export interface GlideClock {
  // How long the latest step takes at the rider's own pace, and how long ago it was queued.
  stepMs: number
  sinceStep: number
  // How late its steps have landed lately, in ms past the time the step before took to ride (see
  // GLIDE_MAX_LAG_MS), wearing off over GLIDE_JITTER_HALF_LIFE_MS.
  jitterMs: number
}

// How far behind its latest step the head aims to be: GLIDE_LAG_MS, or more while its steps have
// been landing late.
export function glideLagMs(jitterMs: number): number {
  'worklet'
  return Math.min(GLIDE_MAX_LAG_MS, Math.max(GLIDE_LAG_MS, jitterMs + GLIDE_JITTER_MARGIN_MS))
}

// The clock with a step queued. A step landing later than the one before took to ride, at the same
// pace, is counted toward its lateness (jitterMs); one at a new pace (a Dash, Mud) or after a long wait
// (a freeze, a pause, a new round) isn't.
export function clockStep({ stepMs, sinceStep, jitterMs }: GlideClock, nextStepMs: number, samePace: boolean): GlideClock {
  'worklet'
  const lateMs = sinceStep - stepMs
  const counts = stepMs > 0 && samePace && lateMs > 0 && lateMs <= GLIDE_MAX_JITTER_SAMPLE_MS
  return { stepMs: nextStepMs, sinceStep: 0, jitterMs: counts ? Math.max(jitterMs, lateMs) : jitterMs }
}

// The clock `dt` ms on.
export function clockAdvance({ stepMs, sinceStep, jitterMs }: GlideClock, dt: number): GlideClock {
  'worklet'
  return { stepMs, sinceStep: sinceStep + dt, jitterMs: jitterMs * Math.pow(0.5, dt / GLIDE_JITTER_HALF_LIFE_MS) }
}

// How much of its riding a head does in a frame `dt` ms long, in ms at its own pace, with `leftMs` of it
// still to ride (both as of the start of the frame, and so is the clock): the frame's own time, at a
// pace corrected a little toward its lag behind the latest step. A head that has fallen more than
// GLIDE_MAX_BEHIND_MS further behind skips ahead.
export function glideTravelMs({ stepMs, sinceStep, jitterMs }: GlideClock, leftMs: number, dt: number): number {
  'worklet'
  const behind = leftMs - Math.max(0, glideLagMs(jitterMs) + stepMs - sinceStep)
  if (behind > GLIDE_MAX_BEHIND_MS) return behind + dt
  return Math.min(MAX_PACE, Math.max(MIN_PACE, 1 + behind / GLIDE_CORRECTION_MS)) * dt
}
