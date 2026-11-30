import { Canvas, Path, Skia, type SkPath } from '@shopify/react-native-skia'
import { cellToPixel, type GridCell, type GridSize } from '@tastic/grid'
import { useEffect, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { type SharedValue, useDerivedValue, useSharedValue } from 'react-native-reanimated'

import { EffectRings, PickupGlyph } from '@/shared/BoardPowerups'
import { ArenaBlocks } from '@/shared/match/ArenaBlocks'
import { DazeStars } from '@/shared/match/DazeStars'
import { Gates, useGateColors } from '@/shared/match/Gates'
import { RiderCrash } from '@/shared/match/RiderCrash'
import { RiderHead } from '@/shared/match/RiderHead'
import { HEAD_RADIUS_CELLS } from '@/shared/match/riderSkin'
import { SplitWalls } from '@/shared/match/SplitWalls'
import { changeTrailBars, flatCells, type TrailBars, trailBarsOf, trailBarsPath, trailChange } from '@/shared/match/trailBars'
import { trailPath } from '@/shared/match/trailPath'
import { glideCellsBehind, useRiderGlide } from '@/shared/match/useRiderGlide'
import { type Effects, type Pickup, speedMultiplier } from '@/shared/powerups'
import { useShownEffects } from '@/shared/useShownEffects'

import { TURF_TRAIL_OPACITY } from './constants'
import type { TurfFlight, TurfPhase, TurfPlayer, TurfPowerup, TurfSeat } from './types'

export interface TurfBoardProps {
  grid: GridSize
  cellPx: number
  owner: Uint8Array
  obstacles: GridCell[]
  portals: { a: GridCell; b: GridCell }[]
  players: Record<TurfSeat, TurfPlayer>
  colors: Record<TurfSeat, string>
  orientationMode: 'faceToFace' | 'sideBySide'
  p1OnRight: boolean
  phase: TurfPhase
  tick: number
  // Milliseconds per step, for how long each glide from cell to cell takes.
  intervalMs: number
  // The arena (pillars, gauntlet walls, gates), in the pack's boardStructureColor.
  structureColor: string
  pickups: Pickup<TurfPowerup>[]
  pickupColor: string
}

// Ground is solid, in the seat's own color (Jay), so it reads as owned turf first; the trail is the
// lighter layer above it, and a head on its own ground stands out by its white ring and black line.
const TRAIL_WIDTH = 0.6
const EDGE_STROKE_WIDTH = 1.5

function cellCenter(cell: GridCell, cellPx: number) {
  const { x, y } = cellToPixel(cell, cellPx)
  return { x: x + cellPx / 2, y: y + cellPx / 2 }
}

// One seat's ground as a single path: a rectangle per run of its cells along each row, so even a
// board that's half one color is a few hundred rectangles rather than thousands of cells.
function groundPath(owner: Uint8Array, grid: GridSize, cellPx: number, seat: TurfSeat): SkPath {
  const path = Skia.PathBuilder.Make()
  for (let y = 0; y < grid.rows; y++) {
    let runStart = -1
    for (let x = 0; x <= grid.cols; x++) {
      const mine = x < grid.cols && owner[y * grid.cols + x] === seat
      if (mine && runStart < 0) runStart = x
      else if (!mine && runStart >= 0) {
        path.addRect(Skia.XYWHRect(runStart * cellPx, y * cellPx, (x - runStart) * cellPx, cellPx))
        runStart = -1
      }
    }
  }
  return path.detach()
}

function Ground({ owner, grid, cellPx, seat, color }: { owner: Uint8Array; grid: GridSize; cellPx: number; seat: TurfSeat; color: string }) {
  const path = useMemo(() => groundPath(owner, grid, cellPx, seat), [owner, grid, cellPx, seat])
  return <Path path={path} color={color} />
}

// The cells a rider's trail is drawn through: from the last cell of its ground, so it visibly leaves
// from there, to its head.
const trailCells = (player: Pick<TurfPlayer, 'leftFrom' | 'trail'>): GridCell[] => (player.leftFrom ? [player.leftFrom, ...player.trail] : player.trail)

// How a crash is drawn (RiderCrash), from the cell the rider crashed into and the trail it was riding.
function Crash({ cell, trail, color, cellPx }: { cell: GridCell; trail: readonly GridCell[]; color: string; cellPx: number }) {
  const { x, y } = cellCenter(cell, cellPx)
  return <RiderCrash x={x} y={y} trail={trail} cellPx={cellPx} headRadius={cellPx * HEAD_RADIUS_CELLS} trailWidth={cellPx * TRAIL_WIDTH} trailOpacity={TURF_TRAIL_OPACITY} color={color} />
}

// What a rider's trail and head are drawn from, on the UI thread: where its head is, and its trail as
// bars (trailBars.ts).
interface RiderMotion {
  x: SharedValue<number>
  y: SharedValue<number>
  trail: SharedValue<TrailBars>
}

// Moves a rider's drawing on as the round does. Everything a step changes goes to the UI thread from
// here, through shared values, so the board's Skia tree is only rendered again for something that
// isn't a step: see TurfBoard.
function useRiderMotion({ player, cellPx, tick, intervalMs, playing }: { player: TurfPlayer; cellPx: number; tick: number; intervalMs: number; playing: boolean }): RiderMotion {
  // Its own pace: a cell a tick, two under Dash or Gust, one every other tick under Mud (a frozen
  // rider takes no steps to glide).
  const msPerCell = intervalMs / (speedMultiplier(player.effects, tick + 1) || 1)
  const path = useMemo(() => (player.trail.length > 0 ? player.trail : [player.head]), [player.trail, player.head])
  // Sent home after a crash, the head flies there, landing as the rider's wait at home runs out.
  const flightMs = player.flight ? Math.max(0, player.flight.landsAtTick - tick) * intervalMs : null
  const { x, y } = useRiderGlide({ path, cellPx, msPerCell, snap: !playing, flightMs })

  const { leftFrom, trail: laid } = player
  const cells = useMemo(() => trailCells({ leftFrom, trail: laid }), [leftFrom, laid])
  // How much of the trail's front is drawn live, up to the gliding head (glideCellsBehind).
  const behind = glideCellsBehind(msPerCell) + 1
  const trail = useSharedValue(trailBarsOf(flatCells(cells), behind))
  const sentRef = useRef(cells)
  // Sends what the step changed: the cells it laid, or a whole trail when it's new or gone.
  useEffect(() => {
    const sent = sentRef.current
    sentRef.current = cells
    // Riding its own ground it has no trail, a new empty one every tick.
    if (sent === cells || (sent.length === 0 && cells.length === 0)) return
    const change = trailChange(sent, cells)
    if (change) {
      const { dropped, added } = change
      const front = behind + added.length / 2
      trail.modify((current) => {
        'worklet'
        return changeTrailBars(current, dropped, added, front)
      })
    } else {
      const flat = flatCells(cells)
      trail.modify(() => {
        'worklet'
        return trailBarsOf(flat, behind)
      })
    }
  }, [cells, behind, trail])

  return useMemo(() => ({ x, y, trail }), [x, y, trail])
}

// What a rider looks like in play, apart from where it is: only what changes it changes this object.
interface RiderLook {
  color: string
  effects: Effects
  flying: boolean
  // Its last crash under Crash Sends Home: where it crashed, and the trail it lost.
  crash: TurfFlight | null
}

function useRiderLook(player: TurfPlayer, color: string, playing: boolean): RiderLook {
  const effects = useShownEffects(player.effects)
  const flying = player.flight !== null
  // Kept past its landing, so the burst and the wipe play out while it flies home and rides on, until
  // its next crash or the next round.
  const [crash, setCrash] = useState<TurfFlight | null>(null)
  if (playing && player.flight && player.flight !== crash) setCrash(player.flight)
  else if (!playing && crash) setCrash(null)
  return useMemo(() => ({ color, effects, flying, crash }), [color, effects, flying, crash])
}

function Rider({ motion, look, cellPx }: { motion: RiderMotion; look: RiderLook; cellPx: number }) {
  const { x, y, trail } = motion
  // The trail as one path, built every frame through its cells as far as the gliding head has got
  // and on to the head, so it's one strength all along: it was the cells behind the head plus a line on
  // to it, which doubled up just behind the head. Broken at a gate.
  const path = useDerivedValue(() => trailBarsPath(trail.value, x.value, y.value, cellPx))
  const headRadius = cellPx * HEAD_RADIUS_CELLS
  return (
    <>
      <Path path={path} style='stroke' strokeWidth={cellPx * TRAIL_WIDTH} strokeCap='round' strokeJoin='round' color={look.color} opacity={TURF_TRAIL_OPACITY} />
      {look.crash && <Crash key={look.crash.startTick} cell={look.crash.from} trail={look.crash.trail} color={look.color} cellPx={cellPx} />}
      <RiderHead x={x} y={y} radius={headRadius} color={look.color} />
      <EffectRings x={x} y={y} headRadius={headRadius} effects={look.effects} />
      {/* Flying home and standing there until it lands is the crash's daze. */}
      {look.flying && <DazeStars x={x} y={y} headRadius={headRadius} />}
    </>
  )
}

// A rider before the round or after it: whoever lost it crashes as in every game (a rider who was
// suffocated bursts where it stands), and the other stands still with its trail.
function StillRider({ player, color, cellPx }: { player: TurfPlayer; color: string; cellPx: number }) {
  const trail = useMemo(() => trailPath(trailCells(player), cellPx), [player, cellPx])
  if (!player.alive) return <Crash cell={player.crashCell ?? player.head} trail={trailCells(player)} color={color} cellPx={cellPx} />
  const { x, y } = cellCenter(player.head, cellPx)
  return (
    <>
      <Path path={trail} style='stroke' strokeWidth={cellPx * TRAIL_WIDTH} strokeCap='round' strokeJoin='round' color={color} opacity={TURF_TRAIL_OPACITY} />
      <RiderHead x={x} y={y} radius={cellPx * HEAD_RADIUS_CELLS} color={color} />
      <EffectRings x={x} y={y} headRadius={cellPx * HEAD_RADIUS_CELLS} effects={player.effects} />
    </>
  )
}

export function TurfBoard({ grid, cellPx, owner, obstacles, portals, players, colors, orientationMode, p1OnRight, phase, tick, intervalMs, structureColor, pickups, pickupColor }: TurfBoardProps) {
  const gateColors = useGateColors()
  const playing = phase === 'playing'
  const motion1 = useRiderMotion({ player: players[1], cellPx, tick, intervalMs, playing })
  const motion2 = useRiderMotion({ player: players[2], cellPx, tick, intervalMs, playing })
  const look1 = useRiderLook(players[1], colors[1], playing)
  const look2 = useRiderLook(players[2], colors[2], playing)
  const { 1: color1, 2: color2 } = colors
  // The riders themselves only before the round and after it.
  const still = playing ? null : players

  // The board's Skia tree, rendered again only when something other than a step changes (ground
  // claimed, a box, an effect, a crash): a step moves the riders through shared values
  // (useRiderMotion). Rendering it re-records every piece of it, which a round's steps can't wait for on
  // a slower phone (CLAUDE.md, "Android performance on the LG Stylo 6"), so nothing a step changes
  // belongs in this list. The Canvas is in it too: it registers a frame callback again each time it's
  // rendered.
  return useMemo(() => {
    const seatColors = { 1: color1, 2: color2 }
    return (
      <View style={styles.container}>
        <Canvas style={StyleSheet.absoluteFill}>
          <Ground owner={owner} grid={grid} cellPx={cellPx} seat={1} color={color1} />
          <Ground owner={owner} grid={grid} cellPx={cellPx} seat={2} color={color2} />
          <ArenaBlocks cells={obstacles} cellPx={cellPx} color={structureColor} />
          <Gates portals={portals} cellPx={cellPx} colors={gateColors} />
          {phase !== 'onboarding' && <SplitWalls grid={grid} cellPx={cellPx} orientationMode={orientationMode} p1OnRight={p1OnRight} colors={seatColors} strokeWidth={EDGE_STROKE_WIDTH} />}
          {pickups.map((pickup) => (
            <PickupGlyph key={pickup.id} pickup={pickup} cellPx={cellPx} color={pickupColor} />
          ))}
          {still ? <StillRider key='still-1' player={still[1]} color={color1} cellPx={cellPx} /> : <Rider key='rider-1' motion={motion1} look={look1} cellPx={cellPx} />}
          {still ? <StillRider key='still-2' player={still[2]} color={color2} cellPx={cellPx} /> : <Rider key='rider-2' motion={motion2} look={look2} cellPx={cellPx} />}
        </Canvas>
      </View>
    )
  }, [owner, grid, cellPx, color1, color2, obstacles, structureColor, portals, gateColors, phase, orientationMode, p1OnRight, pickups, pickupColor, still, motion1, motion2, look1, look2])
}

const styles = StyleSheet.create({
  container: { flex: 1 }
})
