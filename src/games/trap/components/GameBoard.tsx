import { Canvas, createPicture, Group, Path, Picture, Skia } from '@shopify/react-native-skia'
import { cellToPixel, isAdjacent } from '@tastic/grid'
import { memo, type ReactNode, useEffect, useMemo, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { Easing, type SharedValue, useDerivedValue, useSharedValue, withTiming } from 'react-native-reanimated'

import { MIN_TRAIL_LENGTH_BEFORE_TRIM, TRAIL_SEVER_EAT_MAX_MS, TRAIL_SEVER_EAT_MIN_MS, TRAIL_SEVER_EAT_MS_PER_CELL } from '@/games/trap/constants/game'
import { Axis, GridCell, GridSize, OrientationMode, Overpass, Player, PlayerMap, PlayerState, Portal, PowerupPickup, SpeedEffect } from '@/games/trap/types'
import { shouldTrimTrailAt, stepsFor } from '@/games/trap/utils/gameEngine'
import { EffectRings, PickupGlyph } from '@/shared/BoardPowerups'
import { ArenaBlocks } from '@/shared/match/ArenaBlocks'
import type { GateColors } from '@/shared/match/gateColors'
import { Gates, useGateColors } from '@/shared/match/Gates'
import { GLIDE_LAG_MS } from '@/shared/match/glideClock'
import { partialTrailPath, RiderCrash } from '@/shared/match/RiderCrash'
import { RiderHead } from '@/shared/match/RiderHead'
import { HEAD_RADIUS_CELLS } from '@/shared/match/riderSkin'
import { EdgeFade, SplitWalls } from '@/shared/match/SplitWalls'
import { changeTrailBars, drawTrail, flatCells, leadCells, type TrailBars, trailBarsOf, trailChange } from '@/shared/match/trailBars'
import { leadingRuns } from '@/shared/match/trailPath'
import { glideCellsBehind, useRiderGlide } from '@/shared/match/useRiderGlide'
import type { Effects, SpeedKind } from '@/shared/powerups'
import { useShownEffects } from '@/shared/useShownEffects'

import { type DeckRect, OverpassDeck, overpassRect, OverpassRoad } from './OverpassBridge'

export interface GameBoardProps {
  // Every rider in the round, in seat order (GameState.seats).
  seats: readonly Player[]
  players: PlayerMap<PlayerState>
  tickIntervalMs: number
  cellPx: number
  grid: GridSize
  orientationMode: OrientationMode
  // Only meaningful when orientationMode === 'sideBySide' - see useOrientationState and
  // TouchInputLayer.tsx's identical prop.
  p1OnRight: boolean
  // Ticks elapsed this round - see GameState's own comment. Drives useRiderMotion's tail creep
  // instead of trail.length, which a laggy trailSpeedTier can leave unchanged on a tick that both
  // grows and trims the trail, and 0 holds the head on its starting cell for a new round.
  tick: number
  pickups: PowerupPickup[]
  // MatchRoundProps' pickupColor - distinct from every player's own trail color, so a glyph never gets
  // mistaken for anyone's head.
  pickupColor: string
  // Static per-round obstacle layout (see GameState's own comment) - drawn by ArenaBlocks.
  obstacles: GridCell[]
  // The app theme's outline color - distinct from primary/secondary/tertiary, so obstacle geometry
  // reads as inert board structure rather than being mistaken for anyone's trail or a pickup.
  obstacleColor: string
  // Static per-round portal pairs (see GameState's own comment) - drawn by Gates, each pair in its
  // own theme-derived color (useGateColors), so a rider can see where a portal comes out.
  portals: Portal[]
  // The Overpass arena's crossing (see GameState's own comment), or null - drawn by OverpassBridge
  // in obstacleColor, with what rides over it drawn again above its deck by RiderOver.
  overpass: Overpass | null
  // The board's own background, the Overpass deck's color.
  deckColor: string
  // The resolved TRAIL_SPEED_RATE number for the active trailSpeedTier (see constants/game.ts) -
  // lets useRiderMotion interpolate the tail's position continuously between trims instead of holding
  // still and then snapping a whole cell forward. Passed as the raw rate, not the tier, so this
  // component stays as decoupled from the tier enum as gameEngine.ts's own tickGame already is.
  trailSpeedRate: number
  // Per-round Settings.wrapEdges - see that field's own comment. Hides Walls below entirely:
  // the boundary outline promises "this edge is fatal," which stops being true once wrap is on.
  wrapEdges: boolean
  // While the players' dashed areas are up (seatAreasShown), the colored edge fades out.
  edgeHidden: boolean
}

function cellCenter(cell: GridCell, cellPx: number) {
  const { x, y } = cellToPixel(cell, cellPx)
  return { x: x + cellPx / 2, y: y + cellPx / 2 }
}

// Thin on purpose - this is a boundary marker, not a trail, and shouldn't compete with the
// trails/heads for visual weight. Flat rather than scaled with cellPx, like the head's ring
// (riderSkin.ts).
const WALL_STROKE_WIDTH = 1.5
// A trail's width, in cells: nearly the whole cell (see Trail).
const TRAIL_WIDTH_CELLS = 0.85

// Every game's mystery box (BoardPowerups' PickupGlyph). The arena's blocks and gates are every
// game's too (ArenaBlocks, Gates).
function Powerups({ pickups, cellPx, color }: { pickups: PowerupPickup[]; cellPx: number; color: string }) {
  return (
    <>
      {pickups.map((pu) => (
        <PickupGlyph key={pu.id} pickup={pu} cellPx={cellPx} color={color} />
      ))}
    </>
  )
}

function Walls({ grid, cellPx, orientationMode, p1OnRight, seats, colors, wrapEdges, hidden }: { grid: GridSize; cellPx: number; orientationMode: OrientationMode; p1OnRight: boolean; seats: readonly Player[]; colors: PlayerMap<string>; wrapEdges: boolean; hidden: boolean }) {
  // None for the whole round under wrapEdges - see GameBoardProps' own comment on that prop. Faded out
  // while the players' dashed areas are up (the countdown, 2 Player's result cards), which would draw a
  // second outline beside it.
  if (wrapEdges) return null

  return (
    <EdgeFade hidden={hidden}>
      <SplitWalls grid={grid} cellPx={cellPx} orientationMode={orientationMode} p1OnRight={p1OnRight} seats={seats} colors={colors} strokeWidth={WALL_STROKE_WIDTH} />
    </EdgeFade>
  )
}

// How far the tail should have visually crept from trail[0] toward trail[1] as of `tick`, as a
// fraction in [0, 1] - reaching exactly 1 on the last tick before gameEngine.ts's own
// shouldTrimTrailAt actually fires the next trim, whatever tick that turns out to be, rather than
// assuming every trim cycle is the same length. `growthRate` isn't a clean "N ticks per trim"
// rate (see TRAIL_SPEED_RATE) - shouldTrimTrailAt's own comment notes it holds the average
// exactly, which it does by spacing individual trims unevenly (e.g. 'fast' fires three trims back
// to back, then skips a tick) - so a formula that assumed a fixed-length cycle (the previous
// version here just took the fractional part of `tick * (1 - growthRate)`) fell short of 1 by a
// wide margin on the short end of that unevenness: 'fast' could leave a whole 0.75 of a cell
// un-crept the instant a trim landed, since tailEdgeEnd (nextCenter, below) jumps to the fresh
// exact cell the moment the real trim happens regardless of how far this got. The visible result
// was the very tail tip appearing to hang a noticeable fraction of a cell *behind* trail[0]'s own
// current position right after every trim (most of a cell on 'fast'), snapping forward to catch
// up, then falling behind again next trim - reading as the tip being slightly detached from the
// rest of the trail rather than a clean continuation of it. Walking the *actual* schedule instead
// (both directions, via the exact same shouldTrimTrailAt the engine trims with, so this can never
// silently drift out of sync with it) fixes that: whatever tick the current cell became the tail
// (`segmentStart`, itself if this tick just trimmed) and whatever tick it next will
// (`nextTrimTick`), progress is this tick's position within *that* span - 1 on the tick right
// before nextTrimTick, however long or short the span actually is. `trailLength` mirrors
// gameEngine.ts's own MIN_TRAIL_LENGTH_BEFORE_TRIM gate on the trim itself - without it this
// would compute a nonzero creep purely from elapsed ticks even during the grace period where the
// trail isn't actually being trimmed yet, visually detaching the tail from trail[0] before any
// cell has really been removed.
function tailProgress(tick: number, growthRate: number, trailLength: number): number {
  if (growthRate >= 1 || trailLength <= MIN_TRAIL_LENGTH_BEFORE_TRIM) return 0
  let nextTrimTick = tick + 1
  while (!shouldTrimTrailAt(nextTrimTick, growthRate)) nextTrimTick++
  let segmentStart = tick
  while (segmentStart > 0 && !shouldTrimTrailAt(segmentStart, growthRate)) segmentStart--
  return (tick - segmentStart + 1) / (nextTrimTick - segmentStart)
}

// Whether the head at (x, y) is riding over the deck: inside it and, by the last piece of the front
// it's moved along, going the deck's way. 1 or 0, an opacity.
function headOnDeck(cells: readonly { x: number; y: number }[], x: number, y: number, cellPx: number, deck: DeckRect, over: Axis) {
  'worklet'
  if (x < deck.x || x > deck.x + deck.width || y < deck.y || y > deck.y + deck.height) return 0
  const runs = leadingRuns(cells, x, y, cellPx)
  for (let r = runs.length - 1; r >= 0; r--) {
    const run = runs[r]
    for (let i = run.length - 1; i > 0; i--) {
      const dx = Math.abs(run[i].x - run[i - 1].x)
      const dy = Math.abs(run[i].y - run[i - 1].y)
      if (dx < 0.01 && dy < 0.01) continue
      return (dy < 0.01 ? 'h' : 'v') === over ? 1 : 0
    }
  }
  return 0
}

// Trap's speed effects in the shared kinds, so its rings are every game's (BoardPowerups'
// EffectRings): Overdrive a boost, Stasis a freeze, Overclock a rush, Hack a reverse.
const SPEED_KINDS: Record<SpeedEffect['type'], SpeedKind> = { overdrive: 'boost', stasis: 'freeze', overclock: 'rush' }

// What a rider's trail, head and rings are drawn from, on the UI thread: where its head and its tail's
// end are, its trail as bars (trailBars.ts), and the chain of cells a Prune or a Shield break-through
// just cut off, with how far it has been eaten away.
interface RiderMotion {
  x: SharedValue<number>
  y: SharedValue<number>
  tailX: SharedValue<number>
  tailY: SharedValue<number>
  bars: SharedValue<TrailBars>
  severedCells: SharedValue<{ x: number; y: number }[]>
  severedProgress: SharedValue<number>
}

// Moves a rider's drawing on as the round does. Everything a step changes goes to the UI thread from
// here, through shared values, so the board's Skia tree is only rendered again for something that
// isn't a step (a crash, a box, an effect): see GameBoard.
function useRiderMotion({ player, tickIntervalMs, cellPx, tick, trailSpeedRate }: { player: PlayerState; tickIntervalMs: number; cellPx: number; tick: number; trailSpeedRate: number }): RiderMotion {
  const trail = player.trail
  const tail = cellCenter(trail[0], cellPx)
  // The cell the tail creeps toward between trims (see tailTarget), or the tail's own when there's
  // nothing else yet, or it's across a gate (which the tail is never drawn across).
  const creepsTo = trail.length > 1 && isAdjacent(trail[0], trail[1]) ? trail[1] : trail[0]
  const nextCenter = cellCenter(creepsTo, cellPx)
  // Continuously interpolated toward nextCenter (see tailProgress) rather than snapping straight to
  // `tail` - the fractional creep between trims, not just the trims themselves, is what needs to
  // animate for the tail to read as *following* rather than holding still and then hopping.
  const progress = tailProgress(tick, trailSpeedRate, trail.length)
  const tailTarget = { x: tail.x + (nextCenter.x - tail.x) * progress, y: tail.y + (nextCenter.y - tail.y) * progress }

  // The head glides from cell to cell at the rider's own pace, as in every game (useRiderGlide): the
  // rider's own time for the cells it rode (two a tick under Overdrive or Overclock), keyed on its own
  // steps, and round a corner rather than across it. A gate or a wrap round the edge is a jump, and a
  // new round (tick 0) holds it on its starting cell. It used to glide over the time since the last
  // tick, which lands on a frame: at the small grid size (about 2.5 frames a cell) a glide either
  // finished early and stood still or was cut short and sped up, as Turf's did (CLAUDE.md, "Smooth
  // riders in Turf and Tag").
  const msPerCell = tickIntervalMs / (stepsFor(player.effects) || 1)
  const { x, y } = useRiderGlide({ path: trail, cellPx, msPerCell, snap: tick === 0 })
  // The tail end creeps too: under a laggy trailSpeedTier (see gameEngine.ts's shouldTrimTrailAt) it
  // also advances, and snapping it forward a whole cell on every trim tick read as janky as the head
  // snapping did before it glided.
  const tailX = useSharedValue(tail.x)
  const tailY = useSharedValue(tail.y)
  // The chain of cells a Prune or Shield break-through just severed from the back, ordered from
  // the break point (nearest the surviving trail) to the old tail (farthest) - see the effect below
  // and severedPath. Grid coordinates, not pixels, so cellPx changing (it never does mid-round, but
  // nothing here should assume that) wouldn't desync it. Plain objects rather than GridCell[] directly
  // only because a shared value's contents need to be worklet-safe/serializable.
  const severedCells = useSharedValue<{ x: number; y: number }[]>([])
  // 0 = the full severed chain still visible, 1 = fully eaten away - see severedPath, which draws
  // only the suffix of severedCells still "ahead of" this progress. Starts at 1 (nothing to show)
  // rather than 0, so an idle trail with no severed segment yet doesn't render one.
  const severedProgress = useSharedValue(1)

  useEffect(() => {
    if (tick === 0) {
      // First paint, or a fresh round via rematch - GameState.tick resets to 0 on every new round
      // (see createInitialGameState), which is what actually distinguishes this from a real tick:
      // rematch resets game *state* but doesn't remount this component. Jump straight to the
      // starting cell instead of creeping there from wherever the previous round ended.
      tailX.value = tailTarget.x
      tailY.value = tailTarget.y
      // A break's own eat-away can still be mid-flight the instant its round ends (see the
      // severed-eat effect's own comment on why that's fine to just let vanish) - clear it here so
      // a rematch's fresh trail doesn't inherit a stale, unrelated severed segment left over from
      // wherever the previous round's animation happened to stop.
      severedCells.value = []
      severedProgress.value = 1
      return
    }
    // Over the tick's own time plus the head's lag behind its steps (useRiderGlide), so the creep is
    // still under way when the next tick lands rather than stopping and setting off again. Targets
    // tailTarget (the fractional creep toward nextCenter - see tailProgress), not `tail` itself, so
    // this animates every tick under a non-static tier, not only the ones that trim a whole cell off.
    // A trail that never follows has nothing to creep, and neither has a crashed rider's, which isn't
    // drawn from here any more.
    if (trailSpeedRate < 1 && player.alive) {
      const duration = tickIntervalMs + GLIDE_LAG_MS
      tailX.value = withTiming(tailTarget.x, { duration, easing: Easing.linear })
      tailY.value = withTiming(tailTarget.y, { duration, easing: Easing.linear })
    }
    // Only an actual new tick should retrigger this - tickIntervalMs changing mid-creep (speed ramp)
    // should finish the current creep at its original pace, not restart it. Keyed on `tick` rather
    // than trail.length: under a laggy trailSpeedTier, a tick that both appends and trims the trail
    // leaves its length unchanged, which would otherwise silently skip it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick])

  // How much of the trail's front is drawn live, up to the gliding head: the head is drawn a little
  // behind its steps (useRiderGlide), so when the next step lands it's still on its way to where the
  // rider stood before it, further back after a stalled frame, and bars drawn up to there would run
  // ahead of it. glideCellsBehind is as far back as it can be, and the step's own cells come on top.
  const behind = glideCellsBehind(msPerCell) + 1
  const bars = useSharedValue(trailBarsOf(flatCells(trail), behind))
  // The trail as it was last sent to the UI thread, read and written only in the effect below.
  const sentRef = useRef({ trail, tick })
  // Sends what the step changed, and starts the eat-away of what a Prune or a Shield break cut off:
  // more cells off the back than the ticks since could have trimmed. Keyed on `trail` itself, not
  // `tick`: a Prune activation (see useGameState.ts's `activate`) trims the trail independent of the
  // tick loop entirely.
  useEffect(() => {
    const sent = sentRef.current
    sentRef.current = { trail, tick }
    if (sent.trail === trail) return
    const change = trailChange(sent.trail, trail)
    if (!change) {
      // A new round's starting cell, nothing to do with the last one's trail.
      const cells = flatCells(trail)
      bars.modify(() => {
        'worklet'
        return trailBarsOf(cells, behind)
      })
      return
    }
    const { dropped, added } = change
    const front = behind + added.length / 2
    bars.modify((current) => {
      'worklet'
      return changeTrailBars(current, dropped, added, front)
    })
    if (dropped === 0 || dropped <= Math.max(1, tick - sent.tick)) return
    // Order: index 0 nearest the break (surviving trail), last index the old tail - the direction
    // severedPath actually eats through, matching where a player's eye is already looking (the
    // break just happened right there) rather than starting from the far, unwatched tail end.
    const removedCells = sent.trail.slice(0, dropped).reverse()
    const duration = Math.min(TRAIL_SEVER_EAT_MAX_MS, Math.max(TRAIL_SEVER_EAT_MIN_MS, removedCells.length * TRAIL_SEVER_EAT_MS_PER_CELL))
    // The surviving tail is now at `tail` (trail[0], post-break) - snapped instantly rather than
    // animated there, since the severed segment below is what now carries the "something just
    // happened" visual. Without this, the tick effect's own withTiming (see above - it runs first
    // within the same commit on a Shield break, which is tick-synchronized; this effect's plain
    // assignment overrides it, the last write in a commit winning) would glide tailX/Y from
    // wherever it was toward the new, generally
    // non-adjacent `tail` in a straight pixel-space line - the exact diagonal this whole mechanism
    // exists to get rid of. Fresh fractional creep toward the new nextCenter (see tailTarget)
    // resumes correctly from here on subsequent ticks with no special-casing needed.
    //
    // react-hooks/immutability doesn't recognize Reanimated's SharedValue as the deliberate,
    // React-Compiler-exempt mutable escape hatch it is - every .value assignment in this file
    // (tailX above included) has this identical shape, and this project
    // doesn't run the React Compiler itself (see eslint.config.cjs, where the rule is 'warn'-only
    // for exactly this reason: a heads-up for a future migration, not an enforced constraint now).
    /* eslint-disable react-hooks/immutability */
    severedCells.value = removedCells.map((c) => ({ x: c.x, y: c.y }))
    severedProgress.value = 0
    severedProgress.value = withTiming(1, { duration, easing: Easing.linear })
    tailX.value = tail.x
    tailY.value = tail.y
    /* eslint-enable react-hooks/immutability */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trail])

  return useMemo(() => ({ x, y, tailX, tailY, bars, severedCells, severedProgress }), [x, y, tailX, tailY, bars, severedCells, severedProgress])
}

// What a rider looks like, apart from where it is: only what changes it changes this object.
interface RiderLook {
  color: string
  effects: Effects
  // The round's end for this rider, or null while it's alive: where its head burst, in px, and the
  // trail it was riding. In a party the rest ride on.
  crash: { x: number; y: number; trail: GridCell[] } | null
}

function useRiderLook({ color, effects, alive, crashCell, trail }: PlayerState, cellPx: number): RiderLook {
  const { speed, control, shield } = effects
  const shown = useShownEffects({ speed: speed && { kind: SPEED_KINDS[speed.type] }, reverse: control, shield })
  // A dead rider's trail never changes again that round.
  const crashTrail = alive ? null : trail
  return useMemo(() => {
    // `crashCell` when set (populated even for an out-of-bounds crash, whose true destination has no
    // `trail` slot of its own - see PlayerState's own comment) so the burst centers exactly on the real
    // collision point rather than the last valid on-grid cell short of it.
    const crash = crashTrail && { ...cellCenter(crashCell ?? crashTrail[crashTrail.length - 1], cellPx), trail: crashTrail }
    return { color, effects: shown, crash }
  }, [color, shown, crashTrail, crashCell, cellPx])
}

// A rider's trail, recorded once a frame (trailBars.ts's drawTrail), or only the pieces of it running
// `along` the Overpass's deck.
function Trail({ motion, color, cellPx, bounds, along }: { motion: RiderMotion; color: string; cellPx: number; bounds: { width: number; height: number }; along: Axis | null }) {
  const { x, y, tailX, tailY, bars } = motion
  // Nearly fill their own cell on purpose - combined with a small cellPx (see constants/game.ts's
  // GRID_CELL_PX), this makes the actual hit-detection boundary obvious at a glance: a trail or head
  // reads as occupying essentially the whole cell it's in, so a one-cell gap between two trails
  // looks (and is) a real, precise near-miss rather than a vague blob-to-blob distance.
  const look = { cellPx, width: cellPx * TRAIL_WIDTH_CELLS, color, along }
  const { width, height } = bounds
  const picture = useDerivedValue(() => createPicture((canvas) => drawTrail(canvas, bars.value, x.value, y.value, tailX.value, tailY.value, look), Skia.XYWHRect(-width, -height, width * 3, height * 3)))
  return <Picture picture={picture} />
}

function Rider({ motion, look, cellPx, bounds }: { motion: RiderMotion; look: RiderLook; cellPx: number; bounds: { width: number; height: number } }) {
  const { x, y, severedCells, severedProgress } = motion
  const trailWidth = cellPx * TRAIL_WIDTH_CELLS
  const headRadius = cellPx * HEAD_RADIUS_CELLS
  // The severed chain's currently-visible suffix, as a Skia path - see partialTrailPath's own
  // comment for the interpolation technique. Renders nothing (Skia strokes an empty/1-point path as
  // nothing) once fully eaten, or when there's no severed segment at all - the idle default.
  const severedPath = useDerivedValue(() => partialTrailPath(severedCells.value, severedProgress.value, cellPx))
  // Round already decided for this player: every game's crash (RiderCrash), mounted the moment
  // `alive` flips false and gone with the next round's fresh rider. The head bursts apart,
  // then the trail wipes itself out from head to tail, leaving nothing behind (in a party it's no
  // longer in the way of the rest, who ride on).
  if (look.crash) return <RiderCrash x={look.crash.x} y={look.crash.y} trail={look.crash.trail} cellPx={cellPx} headRadius={headRadius} trailWidth={trailWidth} color={look.color} />
  return (
    <>
      <Trail motion={motion} color={look.color} cellPx={cellPx} bounds={bounds} along={null} />
      {/* The chain a Prune/Shield break just cut off the trail entirely - no longer part of its bars
      at all, but still visibly eating itself away for a beat rather than just vanishing. */}
      <Path path={severedPath} style='stroke' strokeWidth={trailWidth} strokeCap='round' strokeJoin='round' color={look.color} />
      {/* Over the trail, so its whole ring shows. */}
      <RiderHead x={x} y={y} radius={headRadius} color={look.color} />
      {/* Every game's effect rings, colored by what's driving the effect, so Overdrive and
      Overclock read differently despite sharing the same 2x multiplier. */}
      <EffectRings x={x} y={y} headRadius={headRadius} effects={look.effects} />
    </>
  )
}

// On the Overpass: the same trail again, only the pieces running the deck's way, clipped to the deck
// and drawn over it, so the trail riding across shows on top and the trail riding under stays under
// the deck. The head too, while it's riding over.
function RiderOver({ motion, look, cellPx, bounds, deck }: { motion: RiderMotion; look: RiderLook; cellPx: number; bounds: { width: number; height: number }; deck: { rect: DeckRect; over: Axis } }) {
  const { x, y, bars } = motion
  const headRadius = cellPx * HEAD_RADIUS_CELLS
  const { rect, over } = deck
  const headOpacity = useDerivedValue(() => headOnDeck(leadCells(bars.value), x.value, y.value, cellPx, rect, over))
  if (look.crash) return null
  return (
    <>
      <Group clip={rect}>
        <Trail motion={motion} color={look.color} cellPx={cellPx} bounds={bounds} along={over} />
      </Group>
      <Group opacity={headOpacity}>
        <RiderHead x={x} y={y} radius={headRadius} color={look.color} />
        <EffectRings x={x} y={y} headRadius={headRadius} effects={look.effects} />
      </Group>
    </>
  )
}

// A rider as the board draws it.
interface BoardRider {
  seat: Player
  motion: RiderMotion
  look: RiderLook
}

interface RidersProps {
  seats: readonly Player[]
  players: PlayerMap<PlayerState>
  tickIntervalMs: number
  cellPx: number
  tick: number
  trailSpeedRate: number
  // The riders of the seats before these.
  riders?: readonly BoardRider[]
  children: (riders: readonly BoardRider[]) => ReactNode
}

const NO_RIDERS: readonly BoardRider[] = []

// The round's riders' hooks, a component a seat and the last of them drawing what's handed them all, so
// each seat has hooks of its own however many are in the round. The array it's handed is the same one
// until something about a rider that isn't a step changes (RiderLook), which is what leaves the Canvas as
// it is through one.
function Riders({ seats, riders = NO_RIDERS, children, ...round }: RidersProps) {
  const { players, tickIntervalMs, cellPx, tick, trailSpeedRate } = round
  const [seat, ...rest] = seats
  const player = players[seat]!
  const motion = useRiderMotion({ player, tickIntervalMs, cellPx, tick, trailSpeedRate })
  const look = useRiderLook(player, cellPx)
  const all = useMemo(() => [...riders, { seat, motion, look }], [riders, seat, motion, look])
  if (rest.length === 0) return children(all)
  return (
    <Riders {...round} seats={rest} riders={all}>
      {children}
    </Riders>
  )
}

interface BoardCanvasProps extends Pick<GameBoardProps, 'seats' | 'cellPx' | 'grid' | 'orientationMode' | 'p1OnRight' | 'pickups' | 'pickupColor' | 'obstacles' | 'obstacleColor' | 'portals' | 'overpass' | 'deckColor' | 'wrapEdges' | 'edgeHidden'> {
  riders: readonly BoardRider[]
  colors: PlayerMap<string>
  gateColors: GateColors
}

// The board's Skia tree, rendered again only when something other than a step changes: a step moves
// the riders through shared values (useRiderMotion). Rendering it re-records every piece of it,
// which a round's steps can't wait for on a slower phone (CLAUDE.md, "Android performance on the LG
// Stylo 6"), so nothing a step changes belongs in these props. The Canvas is in it too: it registers a
// frame callback again each time it's rendered.
const BoardCanvas = memo(function BoardCanvas({ seats, cellPx, grid, orientationMode, p1OnRight, pickups, pickupColor, obstacles, obstacleColor, portals, overpass, deckColor, wrapEdges, edgeHidden, riders, colors, gateColors }: BoardCanvasProps) {
  const bounds = { width: grid.cols * cellPx, height: grid.rows * cellPx }
  const deck = overpass && { rect: overpassRect(overpass, cellPx), over: overpass.over }
  return (
    <View style={styles.container}>
      <Canvas style={StyleSheet.absoluteFill}>
        <Walls grid={grid} cellPx={cellPx} orientationMode={orientationMode} p1OnRight={p1OnRight} seats={seats} colors={colors} wrapEdges={wrapEdges} hidden={edgeHidden} />
        {/* Unlike Walls above, shown during onboarding - obstacle/portal/Overpass placement is
        gameplay information a player needs to see before the round starts, not just a boundary
        marker that clutters the countdown's own zone overlay. */}
        <ArenaBlocks cells={obstacles} cellPx={cellPx} color={obstacleColor} />
        <Gates portals={portals} cellPx={cellPx} colors={gateColors} />
        {overpass && <OverpassRoad overpass={overpass} cellPx={cellPx} color={obstacleColor} strokeWidth={WALL_STROKE_WIDTH} />}
        <Powerups pickups={pickups} cellPx={cellPx} color={pickupColor} />
        {riders.map(({ seat, motion, look }) => (
          <Rider key={seat} motion={motion} look={look} cellPx={cellPx} bounds={bounds} />
        ))}
        {/* The Overpass's deck over every rider, then what rides over it. */}
        {overpass && deck && (
          <>
            <OverpassDeck overpass={overpass} cellPx={cellPx} color={obstacleColor} deckColor={deckColor} />
            {riders.map(({ seat, motion, look }) => (
              <RiderOver key={seat} motion={motion} look={look} cellPx={cellPx} bounds={bounds} deck={deck} />
            ))}
          </>
        )}
      </Canvas>
    </View>
  )
})

// Each rider's color, as one object that lasts the round: their state is a new object every step.
function useRiderColors(players: PlayerMap<PlayerState>): PlayerMap<string> {
  const { color: first } = players[1]
  const { color: second } = players[2]
  const third = players[3]?.color
  const fourth = players[4]?.color
  return useMemo(() => ({ 1: first, 2: second, 3: third, 4: fourth }), [first, second, third, fourth])
}

export function GameBoard({ players, tickIntervalMs, tick, trailSpeedRate, ...board }: GameBoardProps) {
  const { seats, cellPx } = board
  const colors = useRiderColors(players)
  // Read out here: the Canvas runs its own renderer, so the theme can't be read inside Gates.
  const gateColors = useGateColors(colors)
  return (
    <Riders seats={seats} players={players} tickIntervalMs={tickIntervalMs} cellPx={cellPx} tick={tick} trailSpeedRate={trailSpeedRate}>
      {(riders) => <BoardCanvas {...board} riders={riders} colors={colors} gateColors={gateColors} />}
    </Riders>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 }
})
