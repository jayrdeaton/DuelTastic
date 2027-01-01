// Renders the shared, unrotated board for every mode (Solo / Vs CPU / 2 Player / a party) - see the plan's
// "Rendering (SnakeBoard.tsx)" section. ONE Canvas, drawn once, containing every alive snake in the
// same coordinate space (never duplicated/rotated per player - that idea was superseded; only small
// HUD/dialog decoration rotates per seat, via @tastic/core elsewhere, never the board itself,
// matching how Trap's own face-to-face arena already works).
//
// Each snake's body renders as a smooth, undulating centerline (steps 1-5 below) rather than rigid
// grid blocks, with a thin accent centerline traced down its back (step 6, in useAccentColor's color), a
// triangular head unaffected by the undulation - with eyes, a nested accent badge in that same raw
// color, and an occasional tongue flick (step 7) - a pulsing food dot (step 8), and a brief
// whole-board flash on game over (step 9) - deliberately NOT Trap's trail-glide/sever/death-
// explosion system, which
// is tuned for a permanent multi-player trail Snake doesn't have (see the plan's own note on this).
// On death, a snake's own eyes swap to an X and its body/head fade out tail-to-head over
// snakeDeathFadeMs (see fadeFactorForDist, and constants/snake.ts) - a lighter-weight, Snake-specific
// take on "crash then animate out" than Trap's own explosion+wipe, gating PlayScreen.tsx's
// GameOverDialog until the slowest dying snake's fade finishes.
import { getColorRoles, useAutoPaperTheme } from '@rific/auto-paper'
import { Canvas, Circle, createPicture, Group, PaintStyle, Picture, Rect, type SkCanvas, type SkColor, Skia, type SkPaint, type SkPath, StrokeCap, StrokeJoin } from '@shopify/react-native-skia'
import { cellToPixel } from '@tastic/grid'
import { MysteryPickup } from '@tastic/sprites/shapes'
import { Fragment, useCallback, useEffect, useMemo, useRef } from 'react'
import { StyleSheet } from 'react-native'
import { Easing, type FrameInfo, type SharedValue, useDerivedValue, useFrameCallback, useSharedValue, withSequence, withTiming } from 'react-native-reanimated'

import { SNAKE_DEATH_FADE_BAND_CELLS, SNAKE_POWERUP_EFFECT_COLORS, SNAKE_POWERUP_PICKUP_RADIUS_RATIO, SNAKE_POWERUP_PULSE_DURATION_MS, SNAKE_POWERUP_PULSE_SCALE, SNAKE_POWERUP_SPAWN_FADE_MS, snakeDeathFadeMs } from '@/games/snake/constants/snake'
import { type SeatSplit, useSeatSplit } from '@/games/snake/hooks/useSeatSplit'
import { Direction, GridCell, GridSize, PlayerMap, SnakeEntity, SnakeGameState, SnakeId, SnakePortal, SnakePowerupPickup, SnakeTunnel } from '@/games/snake/types'
import { partyAccent } from '@/games/snake/utils/accentColor'
import { drawsSlowly, timeFrame, TIMING, UNTIMED } from '@/games/snake/utils/drawPace'
import { advanceSnake, latestBody, queueSnakeStep, restingSnake, type SnakeGlide, snakeProgress, turnSnake } from '@/games/snake/utils/snakeGlide'
import { ArenaBlocks } from '@/shared/match/ArenaBlocks'
import type { GateColors } from '@/shared/match/gateColors'
import { Gates, useGateColors } from '@/shared/match/Gates'
import { MAX_FRAME_MS } from '@/shared/match/glideClock'
import { EdgeFade, SplitWalls } from '@/shared/match/SplitWalls'
import { boardStructureColor } from '@/shared/match/structureColor'
import { usePickedColors } from '@/shared/playerColors'

export interface SnakeBoardProps {
  // One to four, the same for a whole game.
  snakes: SnakeEntity[]
  // One piece, or a party's two (constants/snake.ts's SNAKE_PARTY_FOOD_COUNT), each keeping its place in
  // the list.
  food: readonly GridCell[]
  // Every seat's color, for the gates (useGateColors) and the accent (useAccentColor).
  colors: PlayerMap<string>
  // Static per-round board features from the selected arena (see utils/arenas.ts) - all three
  // default-empty-shaped ('open' produces none of them), so every one of these props is always
  // present and safe to render unconditionally.
  obstacles: GridCell[]
  portals: SnakePortal[]
  tunnels: SnakeTunnel[]
  // Board-wide live powerup pickups (see types/index.ts's SnakePowerupPickup) - empty whenever
  // powerups are off this round.
  pickups: SnakePowerupPickup[]
  phase: SnakeGameState['phase']
  cellPx: number
  grid: GridSize
  // Drives every snake's between-tick glide (see useSnake) - `tick` resets to 0 on a fresh round
  // so retry snaps instead of gliding across the board, `tickIntervalMs` is what a tick's glide takes.
  tick: number
  tickIntervalMs: number
  // The round's Settings.wrapEdges: see Walls' own comment on what this hides and why.
  wrapEdges: boolean
  // PlayScreen.tsx's own OUTER phase ('onboarding' | 'playing' | 'gameOver'), not the `phase` prop above
  // (SnakeGameState['phase'], the engine's narrower 'playing' | 'roundOver' - see useSnakeState.ts's
  // own header comment on why Snake's engine has no 'onboarding' concept of its own at all, unlike
  // Trap's: there, the analogous board reads 'onboarding' straight off state.phase, no second
  // signal needed). Times the countdown (useBodySegments).
  onboarding: boolean
  // While the players' dashed areas are up (seatAreasShown: the countdown, more than one person's game
  // over cards), the colored edge fades out.
  edgeHidden: boolean
}

// What each board below is handed: the same, with the gates' colors and the accent worked out.
type BoardProps = Omit<SnakeBoardProps, 'colors'> & { gateColors: GateColors; accentColor: string }

// Same role Trap's GameBoard.tsx gives its identically-named constant - no reason for this
// board's own boundary stroke to read any thicker or thinner than that one does.
const WALL_STROKE_WIDTH = 1.5

function cellCenter(cell: GridCell, cellPx: number) {
  const { x, y } = cellToPixel(cell, cellPx)
  return { x: x + cellPx / 2, y: y + cellPx / 2 }
}

type Point = { x: number; y: number }

// A point on a snake's way. `out` marks where it comes out of a gate: the way carries straight on there
// from the gate it went into, wherever on the board that is, with nothing drawn between.
interface WayPoint extends Point {
  out?: boolean
}

// A densified centerline sample - step 1/2's output. `nx`/`ny` is the unit perpendicular to the
// local tangent at this sample (used by the wave offset below), `dist` is this sample's cumulative
// arc length from the tail (index 0), used both for the head-relative amplitude ramp and the body's
// own width taper.
interface Sample extends Point {
  nx: number
  ny: number
  dist: number
  // True when this sample is the first point of a new, visually disconnected piece - i.e. the raw
  // point before it is NOT really grid-adjacent, because a wrapEdges crossing or a gate sits between
  // them. unwrapDelta only stops the HEAD from gliding back across a wrap the instant it
  // happens; the resulting seam then stays put in the settled body array for many ticks afterward
  // as the snake keeps moving (until its tail finally passes it). This flag is what stops
  // buildBodyPieces from drawing a straight line across THAT - moveTo-ing past the gap instead of
  // lineTo-ing through it.
  seam: boolean
}

// The most cells a snake's head can legitimately advance in one tick - see snakeEngine.ts's
// stepsForSnake and types/index.ts's SnakeSpeedEffect (multiplier: 0 | 2): a boosted (Sidewind/
// Frenzy) snake covers 2 cells per tick, everything else covers 1. Duplicated here as a plain
// constant rather than importing stepsForSnake itself - several functions below are 'worklet's, and
// calling a non-worklet function from one throws on native (see drawSnake's own centers, which inline
// cellCenter for the same gotcha). Any single-tick head jump bigger than this can only be a
// wrapEdges crossing, never a real move - buildGlideBody/headingAngle/buildCenterlineSamples all
// compare against this (not a bare `1`) so a boosted snake's genuine 2-cell step still glides/turns
// smoothly instead of being mistaken for a wrap.
const MAX_STEPS_PER_TICK = 2

// A raw centerline segment longer than this (see buildCenterlineSamples) can only be a wrapEdges
// seam - never a legitimate step, even a boosted one: MAX_STEPS_PER_TICK is the real cap, and this
// leaves a full cell of margin above it so the cutoff is never in doubt.
const MAX_LEGIT_SEGMENT_CELLS = MAX_STEPS_PER_TICK + 1

// Roughly how far apart (in px) densified samples land along each body segment - dense enough that
// the sine wave below (see WAVE_WAVELENGTH_CELLS) has plenty of resolution to read as a smooth
// curve rather than a faceted polyline.
const SAMPLE_SPACING_PX = 4
// Amplitude of the undulation, as a fraction of one cell.
const WAVE_AMPLITUDE_RATIO = 0.2
// Roughly one full sine cycle per this many cells of body.
const WAVE_WAVELENGTH_CELLS = 3
// The amplitude ramps from 0 (right at the head) up to full over this many cells behind it, so the
// head itself always reads crisp regardless of how the body undulates.
const WAVE_RAMP_CELLS = 3
// Radians/second the shared phase value advances - independent of the discrete grid tick, so the
// slither reads as continuous motion even though the underlying grid steps discretely.
const WAVE_SPEED = 2.4
// The body's own width profile - see bodyHalfWidthAt. Fixed-length (cell-count, not
// length-fraction) taper zones at each end, both narrowing toward a plateau at BODY_MAX_HALF_WIDTH
// in between: the neck tapers down to a non-zero minimum (still a visible tube feeding the head),
// the tail tapers all the way to zero (a genuine point). Because the taper zones are a FIXED
// absolute length rather than a fraction of the snake's own length, a short snake (barely longer
// than the two zones combined) never reaches the plateau at all - the whole body reads as one
// smooth thin-thick-thin spindle, like a stubby little hatchling, while a long snake gets a proper
// long, evenly-thick "adult" torso between two tapered ends.
const BODY_MAX_HALF_WIDTH_RATIO = 0.29
const NECK_MIN_HALF_WIDTH_RATIO = 0.16
const NECK_TAPER_LENGTH_CELLS = 2.2
const TAIL_TAPER_LENGTH_CELLS = 5
const BODY_OUTLINE_THICKNESS_RATIO = 0.08

// Step 1/2 - map a snake's already pixel-centered, tick-interpolated body samples (see
// interpolateBody below) to densified samples with cumulative arc length and a local
// tangent/perpendicular at each. A worklet, called fresh every animation frame from inside
// SnakePicture's `picture` useDerivedValue - unlike a fixed grid body, the interpolated centers below
// move continuously between ticks (see interpolateBody's own comment), so this can no longer be
// memoized to once-per-tick the way it used to be.
function buildCenterlineSamples(centers: WayPoint[], cellPx: number): Sample[] {
  'worklet'
  if (centers.length === 0) return []
  const maxLegitSegLen = MAX_LEGIT_SEGMENT_CELLS * cellPx

  // Step 1: densify every segment with linearly-interpolated extra points roughly every
  // SAMPLE_SPACING_PX apart. Body cells are always exactly one grid-step apart UNLESS a wrapEdges seam
  // or a gate (WayPoint.out) sits between them, so a plain lerp per segment is geometrically correct
  // everywhere except there - a seam has nothing sensible to interpolate (the two ends are on opposite
  // sides of the board), so `b` is pushed straight through as its own disconnected point instead of
  // lerping across the gap.
  const raw: WayPoint[] = [centers[0]]
  const rawSeam: boolean[] = [false]
  for (let i = 1; i < centers.length; i++) {
    const a = centers[i - 1]
    const b = centers[i]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const segLen = Math.hypot(dx, dy)
    if (b.out || segLen > maxLegitSegLen) {
      raw.push(b)
      rawSeam.push(true)
      continue
    }
    const steps = Math.max(1, Math.round(segLen / SAMPLE_SPACING_PX))
    for (let s = 1; s <= steps; s++) {
      const t = s / steps
      raw.push({ x: a.x + dx * t, y: a.y + dy * t })
      rawSeam.push(false)
    }
  }

  // Step 2: cumulative arc length + local tangent/perpendicular (central difference, falling back
  // to a forward/backward difference at the two ends, and at either side of a seam - reading across
  // one would compute a tangent pointing clear across the board, the same failure mode a raw lineTo
  // would have).
  const samples: Sample[] = new Array(raw.length)
  let cumulative = 0
  for (let i = 0; i < raw.length; i++) {
    // A wrap's true pixel gap is the wrap distance itself - substituting one cell's worth instead
    // keeps the taper/wave/fade math below (all purely dist-based) proportional to the body's
    // actual cell count rather than one huge jump dominating the total. A gate has no length of its
    // own: the step through it is the one into it.
    if (i > 0) cumulative += raw[i].out ? 0 : rawSeam[i] ? cellPx : Math.hypot(raw[i].x - raw[i - 1].x, raw[i].y - raw[i - 1].y)
    const hasPrev = i > 0 && !rawSeam[i]
    const hasNext = i < raw.length - 1 && !rawSeam[i + 1]
    const prev = hasPrev ? raw[i - 1] : raw[i]
    const next = hasNext ? raw[i + 1] : raw[i]
    const tx = next.x - prev.x
    const ty = next.y - prev.y
    const tlen = Math.hypot(tx, ty) || 1
    // Perpendicular = tangent rotated 90 degrees. Which of the two perpendicular directions this
    // picks doesn't matter - the sine below swings symmetrically through both.
    samples[i] = { x: raw[i].x, y: raw[i].y, nx: -ty / tlen, ny: tx / tlen, dist: cumulative, seam: rawSeam[i] }
  }
  return samples
}

// Step 0 (glide) - the engine advances `snake.body` in whole-cell jumps once per
// SNAKE_TICK_INTERVAL_MS (see useSnakeState.ts's rAF loop); rendering that directly, as this board
// used to, made the whole snake visibly teleport a full cell every tick instead of reading as
// continuous motion.
//
// Interpolating each same-index cell independently (prevBody[i] -> currBody[i]) was the first cut
// at this and reads fine on a straight stretch, but at a turn it draws a straight chord between two
// unrelated points on either side of the bend - visibly cutting the corner instead of following the
// actual right-angle path. The fix, generalized from Trap's GameBoard.tsx's own head/tail
// glide (see its partialTrailPath): treat the body as a fixed-length rope sliding along its own
// unchanged path - the head extends from its old cell toward the new one, the tail retracts from
// its old cell toward the next one *by the exact same fraction*, and every interior point (any
// corner strictly between them) never moves at all. A corner can only ever be cut if some vertex
// that should stay put is instead lerped toward an unrelated target - this never moves one.
// A raw single-axis delta (new cell minus old cell, e.g. newHead.x - oldHead.x), corrected for a
// wrapEdges crossing on that axis. wrapEdges can land the new head non-adjacent to where it just
// was (e.g. the last column wrapping to the first) - `raw` would then be a huge, whole-board-
// spanning number instead of the genuine +-1 (or +-2, boosted) step that actually happened.
// Compared against MAX_STEPS_PER_TICK, not a bare `1`, so a boosted snake's own legitimate 2-cell
// step is left untouched. Correcting it back to the real small step (rather than the previous
// approach of just snapping the whole tick's glide to its settled, no-motion shape) is what lets
// buildGlideBody/headingAngle glide THROUGH a wrap exactly like any other step - see buildGlideBody
// and wrapEcho for how the result (now legitimately just outside [0, size)) gets
// rendered as a body sliding off one edge while a translated echo enters the other.
function unwrapDelta(raw: number, size: number): number {
  'worklet'
  if (Math.abs(raw) <= MAX_STEPS_PER_TICK) return raw
  return raw > 0 ? raw - size : raw + size
}

// The most head cells one commit can add: MAX_STEPS_PER_TICK a tick for each of useSnakeState's
// MAX_CATCH_UP_TICKS (4) ticks. More than that, or a body that doesn't line up, is a new round or
// something else this can't glide through, so the snake is just drawn where it is.
const MAX_GLIDE_STEPS = MAX_STEPS_PER_TICK * 4

// A cell on a snake's way, and how far along it that is, in cells.
interface WayCell extends WayPoint {
  s: number
}

// The gate a snake goes into to come out at `cell`, or null when there's no gate there. A cell of the
// body on a gate was always come out at (the engine sends a snake that steps onto one straight to the
// other of the pair), so the way there runs into that other one first.
function gateInto(cell: GridCell, portals: readonly SnakePortal[]): GridCell | null {
  'worklet'
  for (const { a, b } of portals) {
    if (cell.x === b.x && cell.y === b.y) return a
    if (cell.x === a.x && cell.y === a.y) return b
  }
  return null
}

// Carries the way on from the body's cell `from` to the next, `to`: through a gate, into the one and
// out of the other, or a cell on - unwrapped across an edge when `unwrap` is set.
function carryOn(path: WayCell[], from: GridCell, to: GridCell, grid: GridSize, portals: readonly SnakePortal[], unwrap: boolean) {
  'worklet'
  const last = path[path.length - 1]
  const s = last.s + 1
  const gate = gateInto(to, portals)
  if (gate && Math.abs(gate.x - from.x) + Math.abs(gate.y - from.y) === 1) {
    path.push({ x: last.x + gate.x - from.x, y: last.y + gate.y - from.y, s })
    path.push({ x: to.x, y: to.y, s, out: true })
  } else if (unwrap) path.push({ x: last.x + unwrapDelta(to.x - from.x, grid.cols), y: last.y + unwrapDelta(to.y - from.y, grid.rows), s })
  else path.push({ x: to.x, y: to.y, s })
}

// A body as a way along its cells, through any gates it lies across.
function bodyWay(body: GridCell[], grid: GridSize, portals: readonly SnakePortal[]): WayCell[] {
  'worklet'
  const path: WayCell[] = [{ x: body[0].x, y: body[0].y, s: 0 }]
  for (let i = 1; i < body.length; i++) carryOn(path, body[i - 1], body[i], grid, portals, false)
  return path
}

// How a body got from `prevBody` to `currBody` in one commit, as one path to slide along: the old
// body, tail to head, then each new head cell (`steps` of them), unwrapped across any wrapEdges
// crossing so the path stays continuous (a cell can land just outside the board, see wrapEcho).
// The head moves `steps` cells along it and the tail `tailSteps` (the steps less any growth, plus
// any cells trimmed off the tail by Constrict or a break-through). A slow phone's JS thread often
// commits two to four ticks at once, and before 2026-11-29 the glide treated any jump of three or
// more cells as a wrapEdges crossing, so the head was drawn off on its own and the neck cut there
// (the "heads coming apart" seen on the emulator and on the LG Stylo 6). Null when `currBody`'s
// head cells don't continue `prevBody`'s.
interface GlidePath {
  path: WayCell[]
  // How far along the path the old head is.
  head: number
  steps: number
  tailSteps: number
}

export function glidePath(prevBody: GridCell[], currBody: GridCell[], grid: GridSize, portals: readonly SnakePortal[] = []): GlidePath | null {
  'worklet'
  const n = prevBody.length
  const m = currBody.length
  if (n === 0 || m === 0) return null
  const oldHead = prevBody[n - 1]
  let steps = -1
  for (let k = 0; k <= Math.min(m - 1, MAX_GLIDE_STEPS); k++) {
    const cell = currBody[m - 1 - k]
    if (cell.x === oldHead.x && cell.y === oldHead.y) {
      steps = k
      break
    }
  }
  if (steps < 0) return null
  const path = bodyWay(prevBody, grid, portals)
  for (let i = m - steps; i < m; i++) carryOn(path, currBody[i - 1], currBody[i], grid, portals, true)
  return { path, head: n - 1, steps, tailSteps: Math.max(0, steps + n - m) }
}

// The stretch of a path between two distances along it: an interpolated point at each end, and every
// cell between, so a corner on the way is visited rather than cut, and a gate gone through. An end
// part way over a wrapped edge slides off the board rather than across it.
function subPath(path: WayCell[], from: number, to: number, grid: GridSize): WayPoint[] {
  'worklet'
  const at = (pos: number): Point => {
    let i = path.length - 1
    while (i > 0 && path[i].s > pos) i--
    const cell = path[i]
    const t = pos - cell.s
    if (t <= 0 || i === path.length - 1) return { x: cell.x, y: cell.y }
    const next = path[i + 1]
    return { x: cell.x + unwrapDelta(next.x - cell.x, grid.cols) * t, y: cell.y + unwrapDelta(next.y - cell.y, grid.rows) * t }
  }
  const points: WayPoint[] = [at(from)]
  let last = from
  for (const { x, y, s, out } of path) {
    if (s <= from || s > to) continue
    points.push({ x, y, out })
    last = s
  }
  if (to > last) points.push(at(to))
  return points
}

// The body as drawn `progress` of the way through a commit. Nothing on the way between its two ends
// moves: the head end slides on along the path and the tail end along after it, by the same fraction of
// their own distances. A body that grew keeps its tail where it is.
function buildGlideBody(glide: GlidePath | null, currBody: GridCell[], progress: number, grid: GridSize, portals: readonly SnakePortal[]): WayPoint[] {
  'worklet'
  if (!glide) return currBody.length > 0 ? bodyWay(currBody, grid, portals) : []
  return subPath(glide.path, glide.tailSteps * progress, glide.head + glide.steps * progress, grid)
}

// The head's own facing angle (radians, atan2 convention), used by the triangular head/eyes/tongue
// below. Smoothly interpolated across the exact same glide window buildGlideBody uses, rather than
// snapping the instant a turn commits - turning the head instantly while the body behind it is still
// gliding through the bend would look disconnected from its own neck. Deliberately computed from
// the path's own cells rather than from the glide's own interpolated centers: the last two of those are
// momentarily coincident right at progress=0, which would make an angle computed from their difference
// briefly undefined.
const DIRECTION_ANGLE: Record<Direction, number> = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 }

function normalizeAngleDelta(delta: number): number {
  'worklet'
  // Wraps to (-PI, PI] so interpolating always turns the short way - always exactly +-PI/2 here in
  // practice, never the long way around, since a snake can never reverse into itself.
  let d = delta % (2 * Math.PI)
  if (d > Math.PI) d -= 2 * Math.PI
  if (d < -Math.PI) d += 2 * Math.PI
  return d
}

function headingAngle(glide: GlidePath | null, progress: number, direction: Direction, grid: GridSize): number {
  'worklet'
  // A fresh spawn, a frozen snake that was trimmed or a body that can't be followed isn't going anywhere:
  // the engine's own already-resolved `direction` is its heading.
  if (!glide || glide.steps === 0) return DIRECTION_ANGLE[direction]
  const { path } = glide
  // The way the path runs from `s` to the next cell: on out of a gate, and over a wrapped edge, as the
  // step it really was.
  const angleOf = (s: number): number => {
    let i = path.length - 1
    while (i > 0 && path[i].s > s) i--
    const next = path[i + 1]
    return Math.atan2(unwrapDelta(next.y - path[i].y, grid.rows), unwrapDelta(next.x - path[i].x, grid.cols))
  }
  // Facing along whichever cell of the path the head is gliding through, turning from the way it came
  // into it over the length of that cell.
  const head = glide.head + glide.steps * progress
  const j = Math.min(Math.floor(head), glide.head + glide.steps - 1)
  const to = angleOf(j)
  const from = j >= 1 ? angleOf(j - 1) : to
  return from + normalizeAngleDelta(to - from) * Math.min(1, head - j)
}

// Step 3 - offset each sample perpendicular to its tangent by amplitude * sin(phase + dist *
// frequency), ramping amplitude from 0 at the head up to full over the first few cells behind it.
// A standalone 'worklet' function (rather than an inline arrow) since it's called from inside
// SnakePicture's `picture` useDerivedValue - see Trap's GameBoard.tsx's partialTrailPath for the same
// precedent/reasoning in this codebase family. `total` is the reference the head-relative ramp
// measures from - the body's own true arc length normally, but see `picture`'s own `referenceTotal`
// for why a growing snake passes something else instead (a sample past it just reads as "beyond
// the head," clamping its ramp to 0 - no separate growing-branch logic needed here).
function offsetSamplesForWave(samples: Sample[], phase: number, frequency: number, amplitude: number, rampLength: number, total: number): Point[] {
  'worklet'
  if (samples.length === 0) return []
  const points: Point[] = new Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]
    const distFromHead = total - s.dist
    const ramp = rampLength > 0 ? Math.min(1, Math.max(0, distFromHead / rampLength)) : 1
    const offset = amplitude * ramp * Math.sin(phase + s.dist * frequency)
    points[i] = { x: s.x + s.nx * offset, y: s.y + s.ny * offset }
  }
  return points
}

// The body's own half-width at a given arc-length position - shared by buildBodyPieces below AND
// the centerline accent (a thinner stroke over the same pieces, see BELLY_ACCENT_WIDTH_FRACTION),
// so the accent is geometrically guaranteed to never poke out past the body's own edge, in the
// taper zones or anywhere else, rather than maintaining the taper math twice and risking the two
// drifting apart.
//
// The neck ramp (0 right at the head, 1 once NECK_TAPER_LENGTH_CELLS away from it) and the tail
// ramp (0 right at the tail tip, 1 once TAIL_TAPER_LENGTH_CELLS away from it) are each computed
// independently from their own end, then combined by taking whichever is currently more restrictive
// (Math.min) - that's what makes a short snake's two taper zones smoothly merge into one spindle
// instead of the neck's own far-end value leaking into a region that's also close to the tail.
// `isOutline` picks between the two nested profiles the double-stroke trick needs (see BodyPiece's
// outlineWidth/fillWidth): the outer, full vivid-color layer, or the inner, container-color one
// drawn on top of it, BODY_OUTLINE_THICKNESS_RATIO narrower everywhere.
function bodyHalfWidthAt(dist: number, total: number, cellPx: number, isOutline: boolean): number {
  'worklet'
  const maxHalf = BODY_MAX_HALF_WIDTH_RATIO * cellPx
  const neckHalf = NECK_MIN_HALF_WIDTH_RATIO * cellPx
  const neckTaper = NECK_TAPER_LENGTH_CELLS * cellPx
  const tailTaper = TAIL_TAPER_LENGTH_CELLS * cellPx
  const distFromHead = total - dist
  const neckT = Math.min(1, Math.max(0, distFromHead / neckTaper))
  const neckWidth = neckHalf + (maxHalf - neckHalf) * neckT
  const tailT = Math.min(1, Math.max(0, dist / tailTaper))
  const tailWidth = maxHalf * tailT
  const outlineHalf = Math.min(neckWidth, tailWidth)
  if (isOutline) return outlineHalf
  return Math.max(0, outlineHalf - BODY_OUTLINE_THICKNESS_RATIO * cellPx)
}

// Step 5 - the body: rendered as several constant-width STROKE segments rather than one variable-
// width filled shape. A manually-built filled ribbon (offsetting each sample point perpendicular by
// its own half-width) was the first cut at a varying width, but it has no reliable way to round its
// own sharp-turn corners on this platform - see the long version of this story below. A stroke, by
// contrast, gets its round joins/caps from Skia's own native stroker, the exact same one this board
// already trusted for the constant-width body before the taper existed. So: chop the body into a
// fixed number of short constant-width sub-strokes instead of one continuously-varying shape, each
// width sampled from bodyHalfWidthAt at that segment's own midpoint. Adjacent segments share their
// boundary point (see buildBodyPieces) so there's no visible gap, and each one gets its own
// correct round joins/caps for free.
//
// (The abandoned approach, for the record: adding a filled circle at every sample - sized to that
// sample's own half-width - to round away a turn's outer notch and inner pinch, the same thing a
// round stroke join does internally. Skia still antialiases every sub-path's own edge independently
// within one SkPath, though, so wherever a circle's boundary fell *inside* the already-filled
// ribbon - most of every circle, at this sample density - that edge rendered as a faint seam
// anyway: a regular beaded/coiled texture down the whole body, not a smooth tube. The fix for THAT
// is recomputing the path into genuinely non-overlapping contours - `path.simplify()` /
// `Skia.Path.Simplify()` exist for exactly this - but both route to CanvasKit's own
// `makeSimplified()` under the hood on web, which this project's pinned CanvasKit build doesn't
// actually implement (confirmed live: `path.makeSimplified is not a function`), and `path.op()`
// (a manual union) routes to the equally-missing `makeCombined()`. Bailed out to the segmented-
// stroke approach above instead, which never needs either.)
//
// BodySegments' tail and neck segments densely cover the two (fixed-length, see
// bodyHalfWidthAt) taper zones, where the width is actively changing and resolution matters, plus
// exactly one segment for the constant-width plateau between them, however long it is - a long
// snake's plateau doesn't need to be finely chopped, since its width never changes along the way.
// High enough that the width step between adjacent segments stays small enough to read as a
// continuous taper rather than a stack of distinct-width sections - a first cut at 8/4 was visibly
// segmented, especially near the tail's own (now quite long) taper zone. Each segment is one short
// stroke per layer in the snake's recorded picture (see SnakePicture's `picture`), so they're cheap.
// Until 2026-11-29 each was a component with three derived values per layer, about 350 mappers a
// snake that all ran every frame, which held an LG Stylo 6's UI thread at 58 ms a frame and starved
// the JS thread for seconds at a time (see CLAUDE.md, "Android performance on the LG Stylo 6").
export interface BodySegments {
  tail: number
  neck: number
}

// 35, or 18 for a party's three or four where the device is slow to draw them (Jay, 2026-12-01:
// useBodySegments). Every segment is a stroke in each of three layers, and four snakes of 35 held an LG
// Stylo 6 to 17 fps. Close up, 18 shows faint steps along the tail and the neck that 35 doesn't, so
// nobody gets it who doesn't need it; one or two snakes are 35 everywhere, which costs that phone too
// little to give up.
export const BODY_SEGMENTS: BodySegments = { tail: 24, neck: 10 }
export const COARSE_BODY_SEGMENTS: BodySegments = { tail: 12, neck: 5 }

export function bodySegmentCount({ tail, neck }: BodySegments): number {
  'worklet'
  return tail + 1 + neck
}

// One piece of the body. The outline, fill and belly-stripe layers all stroke the same path and
// differ only in width (the stripe is BELLY_ACCENT_WIDTH_FRACTION of fillWidth), so it's built once.
interface BodyPiece {
  path: SkPath
  outlineWidth: number
  fillWidth: number
  // This piece's own midpoint arc length from the tail (index 0 of the centerline) - the death
  // fade's tail-to-head sweep (see fadeFactorForDist) reads this to decide when this piece's own
  // opacity crosses from 1 to 0.
  dist: number
}

// The arc-length boundary between each of the body's segments: `tail` equal sub-ranges of
// [0, tailZoneEnd], one plateau range [tailZoneEnd, neckZoneStart], then `neck` equal sub-ranges of
// [neckZoneStart, total]. Clamping neckZoneStart to be at
// least tailZoneEnd (rather than letting it go negative-length past it) is what makes a short
// "baby" snake's two taper zones collapse the plateau to nothing and directly abut, rather than
// overlapping into an invalid range - bodyHalfWidthAt already handles the resulting width profile
// correctly either way (see its own Math.min of the two ramps), this just keeps the segment
// boundaries themselves sane.
function segmentBreakpoints(total: number, cellPx: number, { tail, neck }: BodySegments): number[] {
  'worklet'
  const tailTaper = TAIL_TAPER_LENGTH_CELLS * cellPx
  const neckTaper = NECK_TAPER_LENGTH_CELLS * cellPx
  const tailZoneEnd = Math.min(tailTaper, total)
  const neckZoneStart = Math.max(total - neckTaper, tailZoneEnd)
  const breaks: number[] = [0]
  for (let i = 1; i <= tail; i++) breaks.push((i / tail) * tailZoneEnd)
  breaks.push(neckZoneStart)
  for (let i = 1; i <= neck; i++) breaks.push(neckZoneStart + (i / neck) * (total - neckZoneStart))
  return breaks
}

// `total` is the reference arc length the body's segments are chopped over - the
// body's own true length normally, but see `picture`'s own `referenceTotal` for why a growing snake
// freezes this at the pre-growth length instead: any live sample past it (the newly-growing bit)
// is simply left uncovered by every segment here, on purpose - buildGrowthStub below is what draws
// that leftover piece.
function buildBodyPieces(points: Point[], samples: Sample[], cellPx: number, total: number, segments: BodySegments): BodyPiece[] {
  'worklet'
  const n = points.length
  if (n === 0) return []
  const breaks = segmentBreakpoints(total, cellPx, segments)
  const count = bodySegmentCount(segments)
  const pieces: BodyPiece[] = []
  for (let seg = 0; seg < count; seg++) {
    const fromDist = breaks[seg]
    const toDist = breaks[seg + 1]
    // The last sample at-or-before fromDist, and the first sample at-or-after toDist - adjacent
    // segments share that boundary sample, so consecutive strokes always touch with no gap.
    let startIdx = 0
    while (startIdx < n - 1 && samples[startIdx + 1].dist <= fromDist) startIdx++
    let endIdx = n - 1
    while (endIdx > 0 && samples[endIdx - 1].dist >= toDist) endIdx--
    const path = Skia.PathBuilder.Make()
    path.moveTo(points[startIdx].x, points[startIdx].y)
    // A seam sample (see Sample.seam) starts a brand new, disconnected piece - moveTo to it instead
    // of lineTo-ing through it, or a wrapEdges crossing sitting anywhere in this segment's span
    // would draw a straight line clear across the board between the two edges it's bridging.
    for (let i = startIdx + 1; i <= endIdx; i++) {
      if (samples[i].seam) path.moveTo(points[i].x, points[i].y)
      else path.lineTo(points[i].x, points[i].y)
    }
    const midDist = (fromDist + toDist) / 2
    pieces.push({ path: path.detach(), outlineWidth: bodyHalfWidthAt(midDist, total, cellPx, true) * 2, fillWidth: bodyHalfWidthAt(midDist, total, cellPx, false) * 2, dist: midDist })
  }
  return pieces
}

// Step 5b - the one bit buildBodyPieces' own frozen `total` deliberately leaves uncovered while
// growing: whatever live samples sit past the pre-growth reference length, i.e. the newly-growing
// piece of neck stretching out toward the live head. Rendered at ONE constant width (the neck's
// own minimum - bodyHalfWidthAt evaluated exactly at the boundary, where distFromHead is 0) rather
// than a taper of its own, so it reads as a fresh stub still being formed rather than an already-
// established, already-tapered length of body - and with no wave offset, already implied for free
// by offsetSamplesForWave's own ramp clamping to 0 for any sample past that same reference. Not
// growing (referenceTotal === the samples' own true total) collapses this to a single moveTo with
// no lineTo after it - Skia draws nothing for that, so the stub is simply invisible outside a
// growth tick, no separate on/off flag needed.
function buildGrowthStub(points: Point[], samples: Sample[], cellPx: number, referenceTotal: number): BodyPiece | null {
  'worklet'
  const n = points.length
  if (n === 0) return null
  let startIdx = 0
  while (startIdx < n - 1 && samples[startIdx + 1].dist <= referenceTotal) startIdx++
  const path = Skia.PathBuilder.Make()
  path.moveTo(points[startIdx].x, points[startIdx].y)
  for (let i = startIdx + 1; i < n; i++) {
    if (samples[i].seam) path.moveTo(points[i].x, points[i].y)
    else path.lineTo(points[i].x, points[i].y)
  }
  return { path: path.detach(), outlineWidth: bodyHalfWidthAt(referenceTotal, referenceTotal, cellPx, true) * 2, fillWidth: bodyHalfWidthAt(referenceTotal, referenceTotal, cellPx, false) * 2, dist: referenceTotal }
}

// How wide the centerline accent reads relative to the body's own current FILL width at that same
// point - a fraction rather than a fixed pixel width, so it scales down through the neck/tail taper
// zones the same way the body itself does, instead of poking out past its own edge there. Same
// value as HeroSnakeTrailCanvas.tsx's own TRAIL_ACCENT_WIDTH_FRACTION, so the two read as the same
// thickness of line.
const BELLY_ACCENT_WIDTH_FRACTION = 0.2
// Same 0.9 the accent read at before it was a plain dashed stripe - a hair short of the body's own
// fully-alive opacity, same role HeroSnakeTrailCanvas.tsx's own TRAIL_ACCENT_OPACITY plays.
const BELLY_ACCENT_OPACITY = 0.9

// Step 4 - a single Reanimated shared value, advanced every frame via useFrameCallback
// (independent of the discrete grid tick), shared by every snake's wave and by the food dot's
// pulse. One driver for the whole board rather than one per snake/glyph - cheaper, and keeps every
// undulation/pulse visibly in sync with the same clock.
function useContinuousPhase(): SharedValue<number> {
  const phase = useSharedValue(0)
  // One callback for the board's life: useFrameCallback registers a changed one again, every step.
  const advance = useCallback(
    (frameInfo: FrameInfo) => {
      'worklet'
      const dtSeconds = (frameInfo.timeSincePreviousFrame ?? 16.67) / 1000
      phase.set(phase.get() + dtSeconds * WAVE_SPEED)
    },
    [phase]
  )
  useFrameCallback(advance)
  return phase
}

// How finely the snakes are cut. A round starts at 35, its countdown is timed with every snake on the
// board, and if that ran slowly a party's are 18 from GO on. It's worked out on the UI thread, where
// the frames are, and never goes back up: a slow device draws the next countdown faster at 18, which
// would put it back to 35. A board is timed afresh each time it's opened.
function useBodySegments(snakes: number, onboarding: boolean): SharedValue<BodySegments> {
  const segments = useSharedValue(BODY_SEGMENTS)
  const pace = useSharedValue(UNTIMED)
  const party = snakes > 2
  // One callback for the board's life, as useContinuousPhase's.
  const onFrame = useCallback(
    (frame: FrameInfo) => {
      'worklet'
      if (!pace.get().timing) return
      pace.set(timeFrame(pace.get(), frame.timeSincePreviousFrame ?? 0))
    },
    [pace]
  )
  useFrameCallback(onFrame, party)
  useEffect(() => {
    if (!party) return
    if (onboarding) {
      pace.set(TIMING)
      return
    }
    segments.modify((cut) => {
      'worklet'
      return drawsSlowly(pace.get()) ? COARSE_BODY_SEGMENTS : cut
    })
    pace.set(UNTIMED)
  }, [party, onboarding, pace, segments])
  return segments
}

// Head shape/decoration ratios - all relative to cellPx, same convention as the wave/belly ratios
// above.
const HEAD_NOSE_DIST_RATIO = 0.74 // nose tip, ahead of the head center
const HEAD_BACK_DIST_RATIO = 0.37 // back vertices, behind the head center
const HEAD_HALF_WIDTH_RATIO = 0.6058 // back vertices' spread either side of center - wider than the
// body's own plateau half-width (BODY_MAX_HALF_WIDTH_RATIO = 0.29) so the head visibly flares out
// from the neck, the way a real snake's head does.
// The four control-point ratios below trace the same rounded wedge as the app-icon artwork (see
// buildHeadPath) - extracted from its SVG path data rather than derived analytically, then
// normalized so the nose distance lands on the existing HEAD_NOSE_DIST_RATIO (everything else,
// eyes/tongue/accent, already anchors off that ratio, so this keeps the nose tip where they expect
// it). The nose's own two control points sit at the *same* forward distance as the nose itself -
// only offset sideways - which is what makes the tip read as a soft, rounded snout rather than a
// sharp point.
const HEAD_NOSE_CP_SIDE_RATIO = 0.2019
const HEAD_QUARTER_CP_FORWARD_RATIO = 0.185
const HEAD_QUARTER_CP_SIDE_RATIO = 0.7067
const HEAD_THREEQ_CP_FORWARD_RATIO = 0.555
const HEAD_THREEQ_CP_SIDE_RATIO = 0.5048
const EYE_FORWARD_RATIO = 0 // roughly level with the head's own center, rather than out near the nose
const EYE_SIDE_RATIO = 0.3
const EYE_RADIUS_RATIO = 0.11
const EYE_COLOR = '#000000'
// A ring around each live eye, in the snake's own color - same identity color the body/head
// already use, just tracing the pupil's own edge.
const EYE_OUTLINE_STROKE_WIDTH_RATIO = 0.065
// A dead snake's eyes swap from the two circles above to an X at each eye's own center - the arm
// half-length and stroke width, both relative to cellPx like every other head dimension.
const EYE_X_ARM_RATIO = 0.11
const EYE_X_STROKE_WIDTH_RATIO = 0.045
const HEAD_ACCENT_SCALE_RATIO = 0.5 // the head's own silhouette, scaled down - see buildHeadAccentPath
const TONGUE_LENGTH_RATIO = 0.36
const TONGUE_FORK_LENGTH_RATIO = 0.13
const TONGUE_FORK_SPREAD_RAD = 0.45
const TONGUE_WIDTH_RATIO = 0.05
const TONGUE_COLOR = '#FF4D6D'
// Occasional flick timing - randomized within a range (rather than a fixed period) so two snakes on
// the same board don't flick in lockstep, and it reads as an idle tic rather than a metronome. A
// one-off event like this gets its own per-snake JS-thread timer (see useSnake's own effect) rather
// than riding the shared, continuously-cycling `phase` clock the wave/pulse use.
const TONGUE_FLICK_MIN_MS = 2200
const TONGUE_FLICK_MAX_MS = 4200
const TONGUE_OUT_MS = 130
const TONGUE_HOLD_MS = 90
const TONGUE_BACK_MS = 170

// The head's own size, as a fraction of full size, at spawn - ramping linearly up to 1 (full size)
// over the first HEAD_GROWTH_APPLES eaten, then holding there - the same "baby, then grown" beat
// the body's own length-relative taper zones already give a fresh spawn (see bodyHalfWidthAt), just
// tied to score/apples eaten instead of the snake's current length. Scales every head-relative
// dimension uniformly (see useSnake's own headScale) rather than the body, which already reads
// small on a short snake purely from its own taper.
const HEAD_START_SCALE = 0.5
const HEAD_GROWTH_APPLES = 6
const HEAD_GROWTH_ANIM_MS = 260

function headScaleForScore(score: number): number {
  const t = Math.min(1, score / HEAD_GROWTH_APPLES)
  return HEAD_START_SCALE + (1 - HEAD_START_SCALE) * t
}

// A point `forward` along the heading direction from (cx, cy), offset `side` further along the
// perpendicular - the one shared building block every head/eye/tongue point below is made of.
function projectFromHead(cx: number, cy: number, angle: number, forward: number, side: number): Point {
  'worklet'
  const ux = Math.cos(angle)
  const uy = Math.sin(angle)
  return { x: cx + ux * forward - uy * side, y: cy + uy * forward + ux * side }
}

// The head itself: a rounded, softly tapered wedge (nose forward, flat-ish back) facing `angle`,
// replacing the old direction-less circle marker - and, as of the ratios above, tracing the exact
// silhouette from the app-icon artwork rather than a straight-edged triangle with rounded corners.
// Three cubic curves (nose->backLeft->backRight->nose) instead of lines-plus-corner-rounding, since
// that's what the icon shape actually is: the nose's own control points sit beside it rather than
// ahead of it, so the tip arrives/leaves side-on - a soft, rounded snout instead of a sharp point.
function buildHeadPath(cx: number, cy: number, angle: number, cellPx: number): SkPath {
  'worklet'
  const nose = projectFromHead(cx, cy, angle, HEAD_NOSE_DIST_RATIO * cellPx, 0)
  const noseCpOut = projectFromHead(cx, cy, angle, HEAD_NOSE_DIST_RATIO * cellPx, HEAD_NOSE_CP_SIDE_RATIO * cellPx)
  const noseCpIn = projectFromHead(cx, cy, angle, HEAD_NOSE_DIST_RATIO * cellPx, -HEAD_NOSE_CP_SIDE_RATIO * cellPx)

  const backLeft = projectFromHead(cx, cy, angle, -HEAD_BACK_DIST_RATIO * cellPx, HEAD_HALF_WIDTH_RATIO * cellPx)
  const backLeftCpIn = projectFromHead(cx, cy, angle, -HEAD_QUARTER_CP_FORWARD_RATIO * cellPx, HEAD_QUARTER_CP_SIDE_RATIO * cellPx)
  const backLeftCpOut = projectFromHead(cx, cy, angle, -HEAD_THREEQ_CP_FORWARD_RATIO * cellPx, HEAD_THREEQ_CP_SIDE_RATIO * cellPx)

  const backRight = projectFromHead(cx, cy, angle, -HEAD_BACK_DIST_RATIO * cellPx, -HEAD_HALF_WIDTH_RATIO * cellPx)
  const backRightCpIn = projectFromHead(cx, cy, angle, -HEAD_THREEQ_CP_FORWARD_RATIO * cellPx, -HEAD_THREEQ_CP_SIDE_RATIO * cellPx)
  const backRightCpOut = projectFromHead(cx, cy, angle, -HEAD_QUARTER_CP_FORWARD_RATIO * cellPx, -HEAD_QUARTER_CP_SIDE_RATIO * cellPx)

  const path = Skia.PathBuilder.Make()
  path.moveTo(nose.x, nose.y)
  path.cubicTo(noseCpOut.x, noseCpOut.y, backLeftCpIn.x, backLeftCpIn.y, backLeft.x, backLeft.y)
  path.cubicTo(backLeftCpOut.x, backLeftCpOut.y, backRightCpIn.x, backRightCpIn.y, backRight.x, backRight.y)
  path.cubicTo(backRightCpOut.x, backRightCpOut.y, noseCpIn.x, noseCpIn.y, nose.x, nose.y)
  path.close()
  return path.detach()
}

// The head's own silhouette again, just smaller - a nested badge continuing the icon's shape
// language onto itself, rather than a straight centerline dash unrelated to the head's own outline.
function buildHeadAccentPath(cx: number, cy: number, angle: number, cellPx: number): SkPath {
  'worklet'
  return buildHeadPath(cx, cy, angle, cellPx * HEAD_ACCENT_SCALE_RATIO)
}

// A dead snake's eyes: an X centered at each eye position (see drawSnake) instead
// of the two solid circles drawn while alive. Both eyes drawn into one shared path - arms angled
// +-45 degrees off `angle` (the head's own heading), following the same rotate-with-heading
// convention every other head-relative decoration (accent, tongue) already uses, rather than a
// fixed screen-aligned X.
function buildDeadEyesPath(leftX: number, leftY: number, rightX: number, rightY: number, angle: number, armLen: number): SkPath {
  'worklet'
  const path = Skia.PathBuilder.Make()
  const centers: [number, number][] = [
    [leftX, leftY],
    [rightX, rightY]
  ]
  for (let i = 0; i < centers.length; i++) {
    const [cx, cy] = centers[i]
    const a = projectFromHead(cx, cy, angle + Math.PI / 4, armLen, 0)
    const b = projectFromHead(cx, cy, angle + Math.PI / 4, -armLen, 0)
    path.moveTo(a.x, a.y)
    path.lineTo(b.x, b.y)
    const c = projectFromHead(cx, cy, angle - Math.PI / 4, armLen, 0)
    const d = projectFromHead(cx, cy, angle - Math.PI / 4, -armLen, 0)
    path.moveTo(c.x, c.y)
    path.lineTo(d.x, d.y)
  }
  return path.detach()
}

// The tongue: a line from the nose that extends and forks as `progress` goes 0->1 (flicked out) and
// reverses coming back down to 0 - see useSnake's own per-snake flick timer. Two short strokes
// from a shared tip, rather than one stroke that splits, since SkPath has no native "fork"
// primitive and this is simpler than one V-shaped polyline sharing a vertex.
function buildTonguePath(cx: number, cy: number, angle: number, cellPx: number, progress: number): SkPath {
  'worklet'
  const path = Skia.PathBuilder.Make()
  if (progress <= 0) return path.detach()
  const nose = projectFromHead(cx, cy, angle, HEAD_NOSE_DIST_RATIO * cellPx, 0)
  const tip = projectFromHead(cx, cy, angle, HEAD_NOSE_DIST_RATIO * cellPx + TONGUE_LENGTH_RATIO * cellPx * progress, 0)
  const forkLen = TONGUE_FORK_LENGTH_RATIO * cellPx * progress
  const forkA = projectFromHead(tip.x, tip.y, angle + TONGUE_FORK_SPREAD_RAD, forkLen, 0)
  const forkB = projectFromHead(tip.x, tip.y, angle - TONGUE_FORK_SPREAD_RAD, forkLen, 0)
  path.moveTo(nose.x, nose.y)
  path.lineTo(tip.x, tip.y)
  path.moveTo(tip.x, tip.y)
  path.lineTo(forkA.x, forkA.y)
  path.moveTo(tip.x, tip.y)
  path.lineTo(forkB.x, forkB.y)
  return path.detach()
}

// The death fade's tail-to-head sweep: `progress` (0->1, see useSnake's own deathProgress) is a
// "wipe front" advancing from the tail (dist=0) to the head (dist=total). A point at `dist` is
// still fully opaque while the front hasn't reached it yet, transitions through `bandPx` worth of
// arc length as the front crosses it (a soft edge, rather than every segment popping off at once),
// and is fully transparent once the front has passed. `progress <= 0` (the common, alive case)
// short-circuits to fully opaque without the rest of the math - notably avoiding dist=0 (the very
// tail tip) reading as already-transparent at progress=0, which the general formula alone would do.
function fadeFactorForDist(dist: number, total: number, progress: number, bandPx: number): number {
  'worklet'
  if (progress <= 0) return 1
  const front = progress * total
  return Math.min(1, Math.max(0, (dist - front) / bandPx))
}

// What a snake looks like apart from where it is: its colors, whether it's alive and the colors of any
// effect rings it's wearing. Nothing a step changes is in here: see useSnake.
export interface SnakeLook {
  color: string
  fillColor: string
  accentColor: string
  alive: boolean
  speedRingColor: string | null
  controlRingColor: string | null
  shieldRingColor: string | null
}

// Where a snake is this frame, what's animating on it and how finely it's cut - every shared value the
// picture reads. `direction` is its heading, the head's fallback angle (see headingAngle).
export interface SnakeMotion {
  prevBody: GridCell[]
  currBody: GridCell[]
  direction: Direction
  progress: number
  wavePhase: number
  deathProgress: number
  headScale: number
  tongueProgress: number
  segments: BodySegments
}

// The board's measurements, fixed for the round.
export interface SnakeMetrics {
  cellPx: number
  cols: number
  rows: number
  // The round's gates, which a snake goes in at one of and comes out at the other.
  portals: readonly SnakePortal[]
  frequency: number
  amplitude: number
  rampLength: number
  bandPx: number
}

// Sets the paint to `color` with its alpha scaled by `opacity`, as Skia's declarative shapes apply
// an `opacity` prop (see @shopify/react-native-skia's sksg Player). False when there's nothing to
// draw, so the caller can skip a fully faded piece.
function setPaintColor(paint: SkPaint, color: SkColor, opacity: number): boolean {
  'worklet'
  if (opacity <= 0) return false
  paint.setColor(color)
  paint.setAlphaf(paint.getAlphaf() * Math.min(1, opacity))
  return true
}

function strokePath(canvas: SkCanvas, paint: SkPaint, path: SkPath, color: SkColor, width: number, opacity: number) {
  'worklet'
  if (!setPaintColor(paint, color, opacity)) return
  paint.setStrokeWidth(width)
  canvas.drawPath(path, paint)
}

// Draws one snake: the body's outline, fill and belly-stripe layers (a stroke a segment
// each, plus the growth stub), then the head, its badge, the eyes (or a dead snake's X), the tongue
// and any effect rings, in the order they've always been drawn. All of it from one set of shared
// values in one pass, so the head can never be a frame apart from its own neck.
export function drawSnake(canvas: SkCanvas, look: SnakeLook, motion: SnakeMotion, metrics: SnakeMetrics) {
  'worklet'
  const { cellPx, frequency, amplitude, rampLength, bandPx } = metrics
  const grid = { cols: metrics.cols, rows: metrics.rows }
  const { prevBody, currBody, progress, deathProgress } = motion
  const glide = glidePath(prevBody, currBody, grid, metrics.portals)
  const floatBody = buildGlideBody(glide, currBody, progress, grid, metrics.portals)
  if (floatBody.length === 0) return
  const centers: WayPoint[] = new Array(floatBody.length)
  for (let i = 0; i < floatBody.length; i++) centers[i] = { x: floatBody[i].x * cellPx + cellPx / 2, y: floatBody[i].y * cellPx + cellPx / 2, out: floatBody[i].out }

  const sampleSet = buildCenterlineSamples(centers, cellPx)
  const total = sampleSet.length > 0 ? sampleSet[sampleSet.length - 1].dist : 0
  // Growing (see buildGlideBody's own growing branch) keeps every existing point fixed in place,
  // but `total` itself still climbs continuously over the whole tick as the new head segment
  // extends out - and since the neck taper + wave ramp are both measured *from the head*
  // (distFromHead = total - dist), every point within reach of either would recompute against that
  // climbing total the whole time, even though it never actually moved: a fixed point one cell
  // behind the head widens by roughly 40% over a single growth tick. Freezing the reference these
  // two measure against at the PRE-growth body's own length - exactly (N-1)*cellPx, since grid
  // steps are always exactly one cell apart, wrapEdges seams included (see buildCenterlineSamples'
  // own seam handling) - keeps the established body looking exactly as it did the instant before
  // eating; only the newly-growing bit (now past that frozen reference) reads as a bare, wave-less
  // neck stub (see buildGrowthStub) until it's folded into the settled body on the NEXT tick.
  const isGrowing = currBody.length > prevBody.length
  const referenceTotal = isGrowing ? (prevBody.length - 1) * cellPx : total
  const points = offsetSamplesForWave(sampleSet, motion.wavePhase, frequency, amplitude, rampLength, referenceTotal)
  const pieces = buildBodyPieces(points, sampleSet, cellPx, referenceTotal, motion.segments)
  const stub = buildGrowthStub(points, sampleSet, cellPx, referenceTotal)

  const color = Skia.Color(look.color)
  const fillColor = Skia.Color(look.fillColor)
  const accentColor = Skia.Color(look.accentColor)
  const paint = Skia.Paint()

  // Body - the wider, vivid outline layer first, then the narrower container-fill layer on top of
  // it, leaving a thin ring of the outline color showing around the fill everywhere along the
  // body's own varying width. Then the centerline accent, a thin line over the fill.
  paint.setStyle(PaintStyle.Stroke)
  paint.setStrokeCap(StrokeCap.Round)
  paint.setStrokeJoin(StrokeJoin.Round)
  for (let i = 0; i < pieces.length; i++) strokePath(canvas, paint, pieces[i].path, color, pieces[i].outlineWidth, fadeFactorForDist(pieces[i].dist, total, deathProgress, bandPx))
  for (let i = 0; i < pieces.length; i++) strokePath(canvas, paint, pieces[i].path, fillColor, pieces[i].fillWidth, fadeFactorForDist(pieces[i].dist, total, deathProgress, bandPx))
  if (stub) {
    const stubFade = fadeFactorForDist(stub.dist, total, deathProgress, bandPx)
    strokePath(canvas, paint, stub.path, color, stub.outlineWidth, stubFade)
    strokePath(canvas, paint, stub.path, fillColor, stub.fillWidth, stubFade)
  }
  for (let i = 0; i < pieces.length; i++) strokePath(canvas, paint, pieces[i].path, accentColor, pieces[i].fillWidth * BELLY_ACCENT_WIDTH_FRACTION, BELLY_ACCENT_OPACITY * fadeFactorForDist(pieces[i].dist, total, deathProgress, bandPx))
  if (stub) strokePath(canvas, paint, stub.path, accentColor, stub.fillWidth * BELLY_ACCENT_WIDTH_FRACTION, BELLY_ACCENT_OPACITY * fadeFactorForDist(stub.dist, total, deathProgress, bandPx))

  // Step 7 - the head: unaffected by the wave, filled with the snake's own full color, its badge
  // in the accent on top. It sits at exactly `dist = total`, the last point the tail-to-head
  // sweep reaches, so it fades out right as the rest of the body finishes disappearing.
  const head = centers[centers.length - 1]
  const angle = headingAngle(glide, progress, motion.direction, grid)
  const headCellPx = cellPx * motion.headScale
  const headOpacity = fadeFactorForDist(total, total, deathProgress, bandPx)
  paint.setStyle(PaintStyle.Fill)
  if (setPaintColor(paint, color, headOpacity)) canvas.drawPath(buildHeadPath(head.x, head.y, angle, headCellPx), paint)
  if (setPaintColor(paint, accentColor, 0.9 * headOpacity)) canvas.drawPath(buildHeadAccentPath(head.x, head.y, angle, headCellPx), paint)

  // Eyes: two small dots level with the head's center, either side of the heading, each ringed in
  // the snake's color; a dead snake's swap to an X at the same spots (see buildDeadEyesPath).
  const eyeLeft = projectFromHead(head.x, head.y, angle, EYE_FORWARD_RATIO * headCellPx, EYE_SIDE_RATIO * headCellPx)
  const eyeRight = projectFromHead(head.x, head.y, angle, EYE_FORWARD_RATIO * headCellPx, -EYE_SIDE_RATIO * headCellPx)
  const black = Skia.Color(EYE_COLOR)
  if (look.alive) {
    const eyeRadius = EYE_RADIUS_RATIO * headCellPx
    for (const eye of [eyeLeft, eyeRight]) {
      paint.setStyle(PaintStyle.Fill)
      setPaintColor(paint, black, 1)
      canvas.drawCircle(eye.x, eye.y, eyeRadius, paint)
      paint.setStyle(PaintStyle.Stroke)
      paint.setStrokeWidth(EYE_OUTLINE_STROKE_WIDTH_RATIO * headCellPx)
      setPaintColor(paint, color, 1)
      canvas.drawCircle(eye.x, eye.y, eyeRadius, paint)
    }
    // The tongue - drawn after the head so the head's outline can't cut a gap where it meets the
    // nose; gone the instant the snake dies rather than fading.
    if (motion.tongueProgress > 0) {
      paint.setStyle(PaintStyle.Stroke)
      paint.setStrokeCap(StrokeCap.Round)
      paint.setStrokeWidth(TONGUE_WIDTH_RATIO * headCellPx)
      setPaintColor(paint, Skia.Color(TONGUE_COLOR), 1)
      canvas.drawPath(buildTonguePath(head.x, head.y, angle, headCellPx, motion.tongueProgress), paint)
    }
  } else if (setPaintColor(paint, black, headOpacity)) {
    paint.setStyle(PaintStyle.Stroke)
    paint.setStrokeCap(StrokeCap.Round)
    paint.setStrokeWidth(EYE_X_STROKE_WIDTH_RATIO * headCellPx)
    canvas.drawPath(buildDeadEyesPath(eyeLeft.x, eyeLeft.y, eyeRight.x, eyeRight.y, angle, EYE_X_ARM_RATIO * headCellPx), paint)
  }

  // Effect tell rings last of all, so an active effect is never buried under the head or tongue.
  // Each is independent - a snake can be, say, both Frenzied and Scaled at once.
  paint.setStyle(PaintStyle.Stroke)
  paint.setStrokeWidth(2)
  const rings: [string | null, number][] = [
    [look.speedRingColor, 0.95],
    [look.controlRingColor, 1.15],
    [look.shieldRingColor, 1.35]
  ]
  for (const [ringColor, scale] of rings) {
    if (ringColor && setPaintColor(paint, Skia.Color(ringColor), headOpacity)) canvas.drawCircle(head.x, head.y, headCellPx * scale, paint)
  }
}

// The pixel offset of a second copy of the snake, or null (the ordinary case) when none is needed. A
// glide across a wrapped edge ends with the head just outside the board, where the canvas cuts it off (see unwrapDelta): the same snake drawn again, shifted by the whole board it
// overshot, slides in from the opposite edge, the classic "exits one edge, enters the other" look. Any
// number of cells in one commit reads the same way.
export function wrapEcho(prevBody: GridCell[], currBody: GridCell[], grid: GridSize, cellPx: number, portals: readonly SnakePortal[] = []): { dx: number; dy: number } | null {
  'worklet'
  const glide = glidePath(prevBody, currBody, grid, portals)
  if (!glide) return null
  const drawnHead = glide.path[glide.path.length - 1]
  const newHead = currBody[currBody.length - 1]
  if (drawnHead.x === newHead.x && drawnHead.y === newHead.y) return null
  return { dx: (newHead.x - drawnHead.x) * cellPx, dy: (newHead.y - drawnHead.y) * cellPx }
}

// How a snake's body was changed since it was last sent to the UI thread: how many cells came off its
// tail, and which were added at its head (two numbers each). `after` is always `before` without its
// first `dropped` cells and with `added` on the end, whatever the two are: a body that isn't the other
// carried on (a new round's) drops it all and adds it all.
export function bodyChange(before: readonly GridCell[], after: readonly GridCell[]): { dropped: number; added: number[] } {
  const same = (a: GridCell, b: GridCell) => a.x === b.x && a.y === b.y
  let dropped = 0
  // Every kept cell is checked: a body can cross itself in a tunnel, so its tail's cell may be in it twice.
  while (before.length - dropped > after.length || !before.every((cell, i) => i < dropped || same(cell, after[i - dropped]))) dropped++
  const added: number[] = []
  for (const { x, y } of after.slice(before.length - dropped)) added.push(x, y)
  return { dropped, added }
}

// What a snake is drawn from, on the UI thread.
interface SnakeValues {
  glide: SharedValue<SnakeGlide>
  headScale: SharedValue<number>
  tongue: SharedValue<number>
  deathProgress: SharedValue<number>
  // The wave's own phase input the instant the snake died, or null while it's alive.
  deathPhase: SharedValue<number | null>
}

interface DrawnSnake {
  id: SnakeId
  values: SnakeValues
  look: SnakeLook
  phaseOffset: number
}

// A snake's drawing, moved on as the round is. Everything a step changes goes to the UI thread from
// here, through shared values, so the board's Skia tree is only rendered again for something that isn't
// a step (a box, an effect, a crash): see SnakeBoard. And nothing here reads a shared value back on the
// JS thread, which waits for the UI thread to be done with its frame, most of 50 ms on an LG Stylo 6.
function useSnake({ snake, tick, tickIntervalMs, phase, accentColor, surfaceColor }: { snake: SnakeEntity; tick: number; tickIntervalMs: number; phase: SharedValue<number>; accentColor: string; surfaceColor: string }): DrawnSnake {
  const { id, body, direction, alive, score, color, effects } = snake

  // The glide from commit to commit (utils/snakeGlide.ts), moved on every frame.
  const glide = useSharedValue(restingSnake(body, direction))
  // The same callback every render, as in useRiderGlide: a changed one is registered again.
  const onFrame = useCallback(
    (frame: FrameInfo) => {
      'worklet'
      const dt = Math.min(frame.timeSincePreviousFrame ?? 0, MAX_FRAME_MS)
      glide.modify((g) => {
        'worklet'
        return advanceSnake(g, dt)
      })
    },
    [glide]
  )
  useFrameCallback(onFrame)
  // The death fade: 0 while alive, animating to 1 once over snakeDeathFadeMs(bodyLength) the instant
  // `alive` flips false - see fadeFactorForDist's own comment for how this drives every segment's
  // tail-to-head opacity.
  const deathProgress = useSharedValue(0)
  const deathPhase = useSharedValue<number | null>(null)

  // Guards against starting the fade again on an unrelated re-render once it's already begun.
  const fadingRef = useRef(false)
  useEffect(() => {
    if (alive || fadingRef.current) return
    fadingRef.current = true
    // Read on the UI thread, where the phase is.
    deathPhase.modify(() => {
      'worklet'
      return phase.value
    })
    deathProgress.value = withTiming(1, { duration: snakeDeathFadeMs(body.length), easing: Easing.linear })
  }, [alive, body.length, deathProgress, phase, deathPhase])

  // What was last sent to the UI thread, read and written only in the effect below.
  const sentRef = useRef({ body, tick, direction })
  useEffect(() => {
    const sent = sentRef.current
    // A Constrict between ticks waits for the next one, so the cells it took off slide away over that
    // tick's step: a glide of its own would hold the head still for it.
    if (tick !== 0 && tick === sent.tick && body !== sent.body) return
    sentRef.current = { body, tick, direction }
    const { dropped, added } = bodyChange(sent.body, body)
    const moved = (current: GridCell[]): GridCell[] => {
      'worklet'
      const next = current.slice(dropped)
      for (let i = 0; i < added.length; i += 2) next.push({ x: added[i], y: added[i + 1] })
      return next
    }
    if (tick === 0) {
      // First paint, or a fresh round (retry), which reuses this same snake id/component instance
      // rather than remounting it - without this branch, the very next real tick would try to glide
      // clear across the board from wherever last round's body ended up to the new spawn point.
      glide.modify((g) => {
        'worklet'
        return restingSnake(moved(latestBody(g)), direction)
      })
      // These are stable Reanimated SharedValue refs, not reactive state. Resetting the fade here on
      // retry is what lets a reused snake id/component instance fade again on its next death, instead
      // of staying stuck at 1 from the previous round.
      /* eslint-disable react-hooks/immutability */
      deathProgress.value = 0
      deathPhase.value = null
      /* eslint-enable react-hooks/immutability */
      fadingRef.current = false
      return
    }
    // A dead snake's body is the exact same array every subsequent tick (tickSnake passes it
    // through untouched) - every OTHER snake's tick still bumps this effect's own `tick` dependency,
    // so without this check a dead or frozen snake would glide nowhere every tick.
    if (body === sent.body) {
      if (direction === sent.direction) return
      glide.modify((g) => {
        'worklet'
        return turnSnake(g, direction)
      })
      return
    }
    // A slow phone's JS thread can commit several ticks at once, and those cells glide over as many
    // tick intervals, not one, so the snake keeps its pace instead of darting ahead and waiting.
    const ms = tickIntervalMs * Math.max(1, Math.min(tick - sent.tick, MAX_GLIDE_STEPS))
    glide.modify((g) => {
      'worklet'
      return queueSnakeStep(g, moved(latestBody(g)), direction, ms)
    })
  }, [tick, tickIntervalMs, body, direction, glide, deathProgress, deathPhase])

  // The head's own size - starts at HEAD_START_SCALE and animates up to full size (1) over the
  // first HEAD_GROWTH_APPLES points scored, then holds - see headScaleForScore's own comment. A
  // slight overshoot easing (Easing.back) on the way up reads as a little satisfied "growth pop"
  // each time it bumps up a notch, rather than a flat linear resize.
  const headScale = useSharedValue(headScaleForScore(score))
  useEffect(() => {
    headScale.value = withTiming(headScaleForScore(score), { duration: HEAD_GROWTH_ANIM_MS, easing: Easing.out(Easing.back(1.5)) })
  }, [score, headScale])

  // The occasional tongue flick - a per-snake JS-thread timer (not the shared, continuously-cycling
  // `phase` driver every other animation on this board rides) since it's a one-off event with its
  // own randomized cadence rather than a continuous cycle. Stops rescheduling the moment the snake
  // dies (a dead snake never flicks again - the cleanup below also cancels any flick already queued
  // up for the instant this snake's `alive` flips).
  const tongue = useSharedValue(0)
  useEffect(() => {
    if (!alive) return undefined
    let cancelled = false
    let timeoutId: ReturnType<typeof setTimeout>
    const scheduleFlick = () => {
      const delay = TONGUE_FLICK_MIN_MS + Math.random() * (TONGUE_FLICK_MAX_MS - TONGUE_FLICK_MIN_MS)
      timeoutId = setTimeout(() => {
        if (cancelled) return
        tongue.value = withSequence(withTiming(1, { duration: TONGUE_OUT_MS, easing: Easing.out(Easing.quad) }), withTiming(1, { duration: TONGUE_HOLD_MS }), withTiming(0, { duration: TONGUE_BACK_MS, easing: Easing.in(Easing.quad) }))
        scheduleFlick()
      }, delay)
    }
    scheduleFlick()
    return () => {
      cancelled = true
      clearTimeout(timeoutId)
    }
  }, [alive, tongue])

  // The body's own fill: auto-paper's standard "container" tint (mostly the theme's own surface
  // color, with just a hint of the snake's hue mixed in - see getColorRoles, the same helper the
  // rest of this app's own tonal-container UI already uses) rather than the snake's full color.
  // Drawn over a slightly wider full-color outline (see BodyPiece) so the vivid color reads as an
  // accent ring around a soft body rather than covering it entirely - the same vivid/muted split
  // the head/body pairing uses.
  const fillColor = useMemo(() => getColorRoles(color, surfaceColor).container, [color, surfaceColor])

  // Head-effect tell rings - up to three independent, concentric stroked circles (one per
  // PlayerEffects axis: speed/control/shield). Colored per the specific type driving each axis (see
  // SNAKE_POWERUP_EFFECT_COLORS' own comment on why Sidewind and Frenzy - same 2x multiplier, opposite
  // "who benefits" framing - need visually distinct colors, not just one generic "boosted" ring) so a
  // player can tell "I did this to myself" from "my opponent did this to me" at a glance, same as the
  // held-item HUD badge does once collected.
  const speedRingColor = effects.speed ? SNAKE_POWERUP_EFFECT_COLORS[effects.speed.type] : null
  const controlRingColor = effects.control ? SNAKE_POWERUP_EFFECT_COLORS[effects.control.type] : null
  const shieldRingColor = effects.shield ? SNAKE_POWERUP_EFFECT_COLORS.scales : null

  // A small fixed per-snake phase offset (id-based, not random) so snakes on the same board
  // don't undulate in perfect lockstep - purely cosmetic variety, not called for by the plan but
  // harmless and cheap since it's just an additive constant on the shared driver.
  const phaseOffset = (id - 1) * 1.3
  return useMemo(
    () => ({
      id,
      values: { glide, headScale, tongue, deathProgress, deathPhase },
      look: { color, fillColor, accentColor, alive, speedRingColor, controlRingColor, shieldRingColor },
      phaseOffset
    }),
    [id, glide, headScale, tongue, deathProgress, deathPhase, color, fillColor, accentColor, alive, speedRingColor, controlRingColor, shieldRingColor, phaseOffset]
  )
}

// Everything a snake draws, recorded every frame into one picture from one pass over its shared values
// (see drawSnake). `phase` is the board's wave clock and `wavePhaseScale` ties the wave's own speed to
// the snakes' pace (see SnakeBoard).
function SnakePicture({ snake, phase, wavePhaseScale, segments, metrics }: { snake: DrawnSnake; phase: SharedValue<number>; wavePhaseScale: number; segments: SharedValue<BodySegments>; metrics: SnakeMetrics }) {
  const { look, phaseOffset } = snake
  const { glide, headScale, tongue, deathProgress, deathPhase } = snake.values
  const boardWidth = metrics.cols * metrics.cellPx
  const boardHeight = metrics.rows * metrics.cellPx

  // Alive: the wave rides the live, still-advancing `phase`. Dead: it holds at deathPhase's own
  // snapshot instead - otherwise the phase (which keeps advancing for the whole board regardless of any
  // one snake's state) would keep sliding the sine underneath a corpse's now-static centers, reading as
  // it gently slithering in place. Freezing the PHASE, not the amplitude, is what lets a corpse hold its
  // last-committed S-curve while it fades (a zeroed amplitude snapped it ramrod straight).
  const picture = useDerivedValue(() => {
    // Faded away: nothing of it is drawn (drawSnake's every opacity is 0), so there's nothing to work out
    // for it while a party's other snakes play on.
    if (deathProgress.value >= 1) return createPicture(() => undefined)
    const { prev, curr, direction } = glide.value.steps[0]
    const motion: SnakeMotion = {
      prevBody: prev,
      currBody: curr,
      direction,
      progress: snakeProgress(glide.value),
      wavePhase: (deathPhase.value ?? phase.value) * wavePhaseScale + phaseOffset,
      deathProgress: deathProgress.value,
      headScale: headScale.value,
      tongueProgress: tongue.value,
      segments: segments.value
    }
    // Wide enough to keep what a glide draws just past an edge (see wrapEcho): a picture recorded
    // without bounds starts at (0, 0) and would cull it.
    const bounds = Skia.XYWHRect(-boardWidth, -boardHeight, boardWidth * 3, boardHeight * 3)
    const drawn = createPicture((canvas) => drawSnake(canvas, look, motion, metrics), bounds)
    const echo = wrapEcho(prev, curr, metrics, metrics.cellPx, metrics.portals)
    if (!echo) return drawn
    return createPicture((canvas) => {
      canvas.drawPicture(drawn)
      canvas.translate(echo.dx, echo.dy)
      canvas.drawPicture(drawn)
    }, bounds)
  })
  return <Picture picture={picture} />
}

// Step 8 - food: a single pulsing dot, styled after Trap's GameBoard.tsx's PowerupGlyph
// (spawn-fade + pulse) as a visual-language reference only - a filled core plus a stroked outline,
// both driven off one shared animation value - not its trail-glide/sever/death-explosion machinery,
// which has no equivalent here. Reuses the same continuous `phase` driver as the snakes' own
// undulation (rather than a second withRepeat loop) so the radius is a literal sine of that shared
// clock, per the plan's "sine pulse" wording, and so the whole board animates off one driver.
// Where a piece of food is, in px: a shared value, so eating it renders nothing on the board again.
type FoodAt = SharedValue<{ x: number; y: number }>

function useFoodAt(piece: GridCell, cellPx: number): FoodAt {
  const { x, y } = cellCenter(piece, cellPx)
  const at = useSharedValue({ x, y })
  useEffect(() => {
    at.value = { x, y }
  }, [at, x, y])
  return at
}

interface FoodDotProps {
  at: FoodAt
  cellPx: number
  phase: SharedValue<number>
  color: string
}

function FoodDot({ at, cellPx, phase, color }: FoodDotProps) {
  const baseRadius = cellPx * 0.32
  const transform = useDerivedValue(() => [{ translateX: at.value.x }, { translateY: at.value.y }])
  const radius = useDerivedValue(() => baseRadius * (1 + 0.22 * Math.sin(phase.value * 1.6)))
  const strokeOpacity = useDerivedValue(() => 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(phase.value * 1.6)))

  return (
    <Group transform={transform}>
      <Circle cx={0} cy={0} r={radius} color={color} />
      <Circle cx={0} cy={0} r={radius} style='stroke' strokeWidth={1.5} color='#FFFFFF' opacity={strokeOpacity} />
    </Group>
  )
}

// Marks the grid's own actual pixel bounds - without this, there's no way to see where a fatal edge
// actually is until you've already crashed into it. With more than one snake the outline is split by
// physical zone via the shared SplitWalls, each snake's part in its own snake.color - mirroring Trap's
// identical Walls (down to "whose wall is whose" being visible at a glance), just sourced from each
// snake's own identity color instead of the theme's primary/secondary roles: unlike Trap
// (whose two "player colors" ARE literally themeColors.primary/secondary, see PlayScreen.tsx there -
// there's no separate identity system to prefer instead), Snake already colors everything else
// about a snake - body and head - by its own snake.color, so the wall matches that
// existing convention rather than introducing a theme-role-based exception just for itself. Solo has
// no second snake to split against, so it's just the one snake's own color around the whole
// perimeter - same "this is your wall" reading, there's just only one snake for it to belong to.
// Hidden entirely under wrapEdges, same reasoning as Trap - an edge that wraps instead of
// killing isn't a wall, so there's nothing true left for an outline to mark. Faded out while the
// players' dashed areas are up (the countdown's, more than one person's game over cards), which would
// draw a second outline beside it, as in every game (EdgeFade).
function Walls({ snakes, grid, cellPx, split, wrapEdges, hidden }: { snakes: readonly DrawnSnake[]; grid: GridSize; cellPx: number; split: SeatSplit; wrapEdges: boolean; hidden: boolean }) {
  if (wrapEdges) return null

  if (snakes.length === 1) {
    // Half its stroke in from the edge, as SplitWalls' are, so all of it is on the board.
    return (
      <EdgeFade hidden={hidden}>
        <Rect x={WALL_STROKE_WIDTH / 2} y={WALL_STROKE_WIDTH / 2} width={grid.cols * cellPx - WALL_STROKE_WIDTH} height={grid.rows * cellPx - WALL_STROKE_WIDTH} style='stroke' strokeWidth={WALL_STROKE_WIDTH} color={snakes[0].look.color} />
      </EdgeFade>
    )
  }

  const colors = Object.fromEntries(snakes.map(({ id, look }) => [id, look.color])) as PlayerMap<string>
  return (
    <EdgeFade hidden={hidden}>
      <SplitWalls grid={grid} cellPx={cellPx} orientationMode={split.orientationMode} p1OnRight={split.p1OnRight} seats={snakes.map(({ id }) => id)} colors={colors} strokeWidth={WALL_STROKE_WIDTH} />
    </EdgeFade>
  )
}

// Step 9 - game-over flash: a brief whole-board opacity pulse the instant `phase` transitions to
// 'roundOver', explicitly simple (a single Rect covering the grid, opacity driven by one shared
// value) rather than Trap's multi-shard per-player death-explosion system, which is tuned for
// a permanent trail Snake doesn't have.
interface GameOverFlashProps {
  phase: SnakeGameState['phase']
  grid: GridSize
  cellPx: number
}

function GameOverFlash({ phase, grid, cellPx }: GameOverFlashProps) {
  const flash = useSharedValue(0)
  const prevPhaseRef = useRef(phase)

  useEffect(() => {
    if (phase === 'roundOver' && prevPhaseRef.current !== 'roundOver') {
      flash.value = withSequence(withTiming(0.55, { duration: 90, easing: Easing.out(Easing.quad) }), withTiming(0, { duration: 280, easing: Easing.in(Easing.quad) }))
    }
    prevPhaseRef.current = phase
  }, [phase, flash])

  const opacity = useDerivedValue(() => flash.value)

  return <Rect x={0} y={0} width={grid.cols * cellPx} height={grid.rows * cellPx} color='#FFFFFF' opacity={opacity} />
}

// Obstacles - the 'pillars'/'gauntlet' arena variants' only visual, drawn as every game in the pack
// draws them: the shared ArenaBlocks, one solid rounded block per pillar or wall in the arena gray.
// Until 2026-11-11 this was a 0.85-opacity square per cell, and on Android's fractional pixel
// densities neighboring squares overlapped at their anti-aliased edges, which showed as seams.
function Obstacles({ obstacles, cellPx, color }: { obstacles: GridCell[]; cellPx: number; color: string }) {
  return <ArenaBlocks cells={obstacles} cellPx={cellPx} color={color} />
}

// Tunnels - Snake's own adapted 'underpass' arena (see types/index.ts's SnakeTunnel comment for how
// its collision semantics differ from Trap's): a translucent corridor highlight along the
// whole run, plus a ring at each mouth so a player can see where to enter. Always a single straight
// run along Snake's one split axis in practice (see utils/arenas.ts's buildTunnel), so unlike
// Trap's own tunnel rendering, no horizontal/vertical branch is needed here.
const TUNNEL_RUNWAY_WIDTH_RATIO = 0.5
const TUNNEL_MOUTH_RADIUS_RATIO = 0.35

function Tunnels({ tunnels, cellPx, color }: { tunnels: SnakeTunnel[]; cellPx: number; color: string }) {
  return (
    <>
      {tunnels.map((tunnel, i) => {
        if (tunnel.cells.length === 0) return null
        const first = tunnel.cells[0]
        const last = tunnel.cells[tunnel.cells.length - 1]
        const topCell = first.y <= last.y ? first : last
        const topLeft = cellToPixel(topCell, cellPx)
        const mouthA = cellCenter(first, cellPx)
        const mouthB = cellCenter(last, cellPx)
        const runwayWidth = cellPx * TUNNEL_RUNWAY_WIDTH_RATIO
        const runwayHeight = Math.abs(last.y - first.y) * cellPx + cellPx
        return (
          <Fragment key={i}>
            <Rect x={topLeft.x + (cellPx - runwayWidth) / 2} y={topLeft.y} width={runwayWidth} height={runwayHeight} color={color} opacity={0.25} />
            <Circle cx={mouthA.x} cy={mouthA.y} r={cellPx * TUNNEL_MOUTH_RADIUS_RATIO} style='stroke' strokeWidth={2} color={color} />
            <Circle cx={mouthB.x} cy={mouthB.y} r={cellPx * TUNNEL_MOUTH_RADIUS_RATIO} style='stroke' strokeWidth={2} color={color} />
          </Fragment>
        )
      })}
    </>
  )
}

// Pickups - the pack's box (@tastic/sprites' MysteryPickup, the shape Trap's, Turf's and Tag's
// boxes are: a see-through fill under a solid ring, growing in when it turns up and then pulsing), so
// it reads as a box and not as a second kind of food (it was a solid dot like FoodDot's, in player
// 2's color). Kept at Snake's own size rather than the other games' (pickupRadiusPx, nearly two cells
// across), since a snake only takes a box from its exact cell. Every live pickup renders identically
// regardless of type - the type is only ever revealed once collected, in the holder's own HUD badge
// (see Readout.tsx).
function Pickups({ pickups, cellPx, color }: { pickups: SnakePowerupPickup[]; cellPx: number; color: string }) {
  const radius = cellPx * SNAKE_POWERUP_PICKUP_RADIUS_RATIO
  return (
    <>
      {pickups.map((pickup) => {
        const center = cellCenter(pickup.cell, cellPx)
        return <MysteryPickup key={pickup.id} x={center.x} y={center.y} radius={radius} color={color} spawnFadeMs={SNAKE_POWERUP_SPAWN_FADE_MS} pulseDurationMs={SNAKE_POWERUP_PULSE_DURATION_MS} pulseScale={SNAKE_POWERUP_PULSE_SCALE} />
      })}
    </>
  )
}

// The board's own accent color for food (useAccentColor) - theme primary/secondary are now live P1/P2
// seat colors (see the shell's loadout and seat colors), so food reads through tertiary instead: the
// same third color, maximally distinct from both seats', that every snake's own centerline accent below
// already uses (see drawSnake) - a neutral role, not either player's own. A party's is as distinct from
// every snake's (partyAccent). Obstacles/tunnels are the
// pack's arena gray (boardStructureColor, the same as every game's; they were the theme's outline,
// which is tinted toward player 1's color) - distinguished from each other by shape, not color.
// Boxes are the theme's text color (white on the dark board, near-black on the light one): no seat,
// no food and no effect ring is drawn in it (they were the theme's secondary, player 2's red).
// Portals are every game's gates (shared/match/Gates.tsx: a spinning vortex, each pair in its own
// theme-derived color and the second pair turning the other way, so a snake can see where one comes
// out), at the size of Snake's own boxes (they were rings in secondaryContainer, a shade of player 2's
// color).
// First-pass color choices - verify visually against the app's actual light/dark palettes.
function useBoard({ gateColors, accentColor, obstacles, portals, tunnels, pickups, phase, cellPx, grid, tickIntervalMs, wrapEdges, onboarding, edgeHidden }: BoardProps, wave: SharedValue<number>, food: readonly FoodAt[], snakes: readonly DrawnSnake[]) {
  const { colors } = useAutoPaperTheme()
  const { onSurface } = colors
  const structureColor = boardStructureColor(colors)
  // The window's shape (or a computer), as TouchInputLayer's zones split it, so the two can't disagree.
  const { orientationMode, p1OnRight } = useSeatSplit()
  const segments = useBodySegments(snakes.length, onboarding)

  // Ties the wave's own temporal speed to the snakes' actual forward pace rather than the fixed,
  // independent WAVE_SPEED constant useContinuousPhase's driver runs at (that constant is tuned for
  // the food dot's own slow ambient pulse instead - see FoodDot). Scaled so the pattern completes
  // exactly one cycle for every WAVE_WAVELENGTH_CELLS a snake travels - i.e. the same pace it's
  // visibly advancing at, not drifting slower/faster underneath it. Multiplying the shared
  // driver rather than replacing it keeps both perfectly correlated off the one clock, no separate
  // timer to desync.
  const forwardCellsPerSecond = 1000 / tickIntervalMs
  const bodyWaveSpeed = (2 * Math.PI * forwardCellsPerSecond) / WAVE_WAVELENGTH_CELLS
  const wavePhaseScale = bodyWaveSpeed / WAVE_SPEED

  // The board's Skia tree, rendered again only when something other than a step changes: a step moves
  // the snakes and the food through shared values (useSnake, useFoodAt). Rendering it re-records every
  // piece of it, reading every animated value on it back from the UI thread, which a round's steps
  // can't wait for on a slower phone (CLAUDE.md, "Android performance on the LG Stylo 6"), so nothing a
  // step changes belongs in this list.
  return useMemo(() => {
    const metrics: SnakeMetrics = { cellPx, cols: grid.cols, rows: grid.rows, portals, frequency: (2 * Math.PI) / (WAVE_WAVELENGTH_CELLS * cellPx), amplitude: WAVE_AMPLITUDE_RATIO * cellPx, rampLength: WAVE_RAMP_CELLS * cellPx, bandPx: SNAKE_DEATH_FADE_BAND_CELLS * cellPx }
    return (
      <Canvas style={StyleSheet.absoluteFill}>
        <Walls snakes={snakes} grid={grid} cellPx={cellPx} split={{ orientationMode, p1OnRight }} wrapEdges={wrapEdges} hidden={edgeHidden} />
        <Obstacles obstacles={obstacles} cellPx={cellPx} color={structureColor} />
        <Tunnels tunnels={tunnels} cellPx={cellPx} color={structureColor} />
        <Gates portals={portals} cellPx={cellPx} colors={gateColors} radius={cellPx * SNAKE_POWERUP_PICKUP_RADIUS_RATIO} />
        {food.map((at, i) => (
          <FoodDot key={i} at={at} cellPx={cellPx} phase={wave} color={accentColor} />
        ))}
        <Pickups pickups={pickups} cellPx={cellPx} color={onSurface} />
        {snakes.map((snake) => (
          <SnakePicture key={snake.id} snake={snake} phase={wave} wavePhaseScale={wavePhaseScale} segments={segments} metrics={metrics} />
        ))}
        <GameOverFlash phase={phase} grid={grid} cellPx={cellPx} />
      </Canvas>
    )
  }, [grid, cellPx, orientationMode, p1OnRight, wrapEdges, edgeHidden, obstacles, tunnels, portals, pickups, structureColor, gateColors, accentColor, onSurface, food, wave, wavePhaseScale, segments, snakes, phase])
}

// What every snake on the board is drawn from besides itself.
function useSnakes({ tick, tickIntervalMs, accentColor }: BoardProps) {
  const { colors } = useAutoPaperTheme()
  const wave = useContinuousPhase()
  return { wave, round: { tick, tickIntervalMs, phase: wave, accentColor, surfaceColor: colors.surface } }
}

function SoloBoard(props: BoardProps) {
  const { wave, round } = useSnakes(props)
  const food = useFoodAt(props.food[0], props.cellPx)
  const snake = useSnake({ snake: props.snakes[0], ...round })
  return useBoard(
    props,
    wave,
    useMemo(() => [food], [food]),
    useMemo(() => [snake], [snake])
  )
}

function DuelBoard(props: BoardProps) {
  const { wave, round } = useSnakes(props)
  const food = useFoodAt(props.food[0], props.cellPx)
  const snake1 = useSnake({ snake: props.snakes[0], ...round })
  const snake2 = useSnake({ snake: props.snakes[1], ...round })
  return useBoard(
    props,
    wave,
    useMemo(() => [food], [food]),
    useMemo(() => [snake1, snake2], [snake1, snake2])
  )
}

// A party's three or four, with two pieces of food.
function TrioBoard(props: BoardProps) {
  const { wave, round } = useSnakes(props)
  const food1 = useFoodAt(props.food[0], props.cellPx)
  const food2 = useFoodAt(props.food[1], props.cellPx)
  const snake1 = useSnake({ snake: props.snakes[0], ...round })
  const snake2 = useSnake({ snake: props.snakes[1], ...round })
  const snake3 = useSnake({ snake: props.snakes[2], ...round })
  return useBoard(
    props,
    wave,
    useMemo(() => [food1, food2], [food1, food2]),
    useMemo(() => [snake1, snake2, snake3], [snake1, snake2, snake3])
  )
}

function QuartetBoard(props: BoardProps) {
  const { wave, round } = useSnakes(props)
  const food1 = useFoodAt(props.food[0], props.cellPx)
  const food2 = useFoodAt(props.food[1], props.cellPx)
  const snake1 = useSnake({ snake: props.snakes[0], ...round })
  const snake2 = useSnake({ snake: props.snakes[1], ...round })
  const snake3 = useSnake({ snake: props.snakes[2], ...round })
  const snake4 = useSnake({ snake: props.snakes[3], ...round })
  return useBoard(
    props,
    wave,
    useMemo(() => [food1, food2], [food1, food2]),
    useMemo(() => [snake1, snake2, snake3, snake4], [snake1, snake2, snake3, snake4])
  )
}

// A board for each number of snakes, since each snake has hooks of its own (useSnake): it's the same for a
// whole game.
const BOARDS = [SoloBoard, DuelBoard, TrioBoard, QuartetBoard]

// The food's color and the stripe's down every snake's back: the theme's tertiary, or in a party one worked out
// from every snake's.
function useAccentColor({ 1: first, 2: second, 3: third, 4: fourth }: PlayerMap<string>): string {
  const { dark } = useAutoPaperTheme()
  const { tertiary } = usePickedColors()
  return useMemo(
    () =>
      third
        ? partyAccent(
            [first, second, third, fourth].filter((color) => color !== undefined),
            dark
          )
        : tertiary,
    [first, second, third, fourth, dark, tertiary]
  )
}

export function SnakeBoard({ colors, ...board }: SnakeBoardProps) {
  const accentColor = useAccentColor(colors)
  const gateColors = useGateColors(colors, accentColor)
  const Board = BOARDS[board.snakes.length - 1]
  return <Board {...board} gateColors={gateColors} accentColor={accentColor} />
}
