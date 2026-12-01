// How smoothly the board is drawn while a countdown holds its snakes still, which is how a slow device is
// told from one that can afford a party's snakes at their finest (SnakeBoardCanvas.tsx's
// useBodySegments). It's measured rather than guessed from the platform or the phone's age: it comes
// down to the graphics chip, and budget phones were still sold with the LG Stylo 6's years later
// (CLAUDE.md, "Four riders on the LG Stylo 6").
export interface DrawPace {
  timing: boolean
  // What's left of the countdown's start, which isn't timed: the screen is still arriving.
  settleMs: number
  frames: number
  slowFrames: number
}

const SETTLE_MS = 500
// A gap this long is the app having been away (or a hidden tab), not a slow frame.
const AWAY_MS = 250
const MIN_FRAMES = 10
// Three of a 60 Hz screen's refreshes, or more. The share of these tells a slow device from one held to 30
// frames a second (an iPhone in Low Power Mode), which draws a steady 33 ms; their averages are too close.
// On the Stylo they're 43 to 79% of a countdown with four snakes, 17 to 27% with three and 2 to 8% with two.
const SLOW_FRAME_MS = 42
const SLOW_SHARE = 1 / 8

export const UNTIMED: DrawPace = { timing: false, settleMs: 0, frames: 0, slowFrames: 0 }
export const TIMING: DrawPace = { timing: true, settleMs: SETTLE_MS, frames: 0, slowFrames: 0 }

// The pace with a frame that came `dt` ms after the one before.
export function timeFrame(pace: DrawPace, dt: number): DrawPace {
  'worklet'
  if (!pace.timing || dt <= 0 || dt > AWAY_MS) return pace
  if (pace.settleMs > 0) return { ...pace, settleMs: pace.settleMs - dt }
  return { ...pace, frames: pace.frames + 1, slowFrames: pace.slowFrames + (dt > SLOW_FRAME_MS ? 1 : 0) }
}

export function drawsSlowly({ frames, slowFrames }: DrawPace): boolean {
  'worklet'
  return frames >= MIN_FRAMES && slowFrames > frames * SLOW_SHARE
}
