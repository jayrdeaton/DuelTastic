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
import { EdgeFade, SplitWalls } from '@/shared/match/SplitWalls'
import { changeTrailBars, flatCells, type TrailBars, trailBarsOf, trailBarsPath, trailChange } from '@/shared/match/trailBars'
import { trailPath } from '@/shared/match/trailPath'
import type { Player, PlayerMap } from '@/shared/match/types'
import { glideCellsBehind, useRiderGlide } from '@/shared/match/useRiderGlide'
import { type Effects, type Pickup, speedMultiplier } from '@/shared/powerups'
import { useShownEffects } from '@/shared/useShownEffects'

import { TURF_TRAIL_OPACITY } from './constants'
import type { TurfFlight, TurfPhase, TurfPlayer, TurfPowerup } from './types'

export interface TurfBoardProps {
  grid: GridSize
  cellPx: number
  owner: Uint8Array
  obstacles: GridCell[]
  portals: { a: GridCell; b: GridCell }[]
  // Every seat in the round, the same ones for as long as the board is up.
  seats: readonly Player[]
  players: PlayerMap<TurfPlayer>
  colors: PlayerMap<string>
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
  // While the players' dashed areas are up (seatAreasShown), the colored edge fades out.
  edgeHidden: boolean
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
function groundPath(owner: Uint8Array, grid: GridSize, cellPx: number, seat: Player): SkPath {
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

function Ground({ owner, grid, cellPx, seat, color }: { owner: Uint8Array; grid: GridSize; cellPx: number; seat: Player; color: string }) {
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
  // The rider itself once it's out, which it stays as until the next round.
  out: TurfPlayer | null
}

function useRiderLook(player: TurfPlayer, color: string, playing: boolean): RiderLook {
  const effects = useShownEffects(player.effects)
  const flying = player.flight !== null
  // Kept past its landing, so the burst and the wipe play out while it flies home and rides on, until
  // its next crash or the next round.
  const [crash, setCrash] = useState<TurfFlight | null>(null)
  if (playing && player.flight && player.flight !== crash) setCrash(player.flight)
  else if (!playing && crash) setCrash(null)
  const out = player.alive ? null : player
  return useMemo(() => ({ color, effects, flying, crash, out }), [color, effects, flying, crash, out])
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

// A rider before the round or after it, standing still with its trail.
function StillRider({ player, color, cellPx }: { player: TurfPlayer; color: string; cellPx: number }) {
  const trail = useMemo(() => trailPath(trailCells(player), cellPx), [player, cellPx])
  const { x, y } = cellCenter(player.head, cellPx)
  return (
    <>
      <Path path={trail} style='stroke' strokeWidth={cellPx * TRAIL_WIDTH} strokeCap='round' strokeJoin='round' color={color} opacity={TURF_TRAIL_OPACITY} />
      <RiderHead x={x} y={y} radius={cellPx * HEAD_RADIUS_CELLS} color={color} />
      <EffectRings x={x} y={y} headRadius={cellPx * HEAD_RADIUS_CELLS} effects={player.effects} />
    </>
  )
}

// One seat's rider, as the board's Skia tree is handed it.
interface DrawnRider {
  seat: Player
  motion: RiderMotion
  look: RiderLook
}

// The board's Skia tree, rendered again only when something other than a step changes (ground
// claimed, a box, an effect, a crash): a step moves the riders through shared values
// (useRiderMotion). Rendering it re-records every piece of it, which a round's steps can't wait for on
// a slower phone (CLAUDE.md, "Android performance on the LG Stylo 6"), so nothing a step changes
// belongs in this list. The Canvas is in it too: it registers a frame callback again each time it's
// rendered.
function Scene({ riders, seats, grid, cellPx, owner, obstacles, portals, players, colors, orientationMode, p1OnRight, phase, structureColor, pickups, pickupColor, edgeHidden }: TurfBoardProps & { riders: readonly DrawnRider[] }) {
  const gateColors = useGateColors(colors)
  // The riders themselves only before the round and after it.
  const still = phase === 'playing' ? null : players

  return useMemo(() => {
    const seatColors = Object.fromEntries(riders.map(({ seat, look }) => [seat, look.color])) as unknown as PlayerMap<string>
    return (
      <View style={styles.container}>
        <Canvas style={StyleSheet.absoluteFill}>
          {riders.map(({ seat, look }) => (
            <Ground key={`ground-${seat}`} owner={owner} grid={grid} cellPx={cellPx} seat={seat} color={look.color} />
          ))}
          <ArenaBlocks cells={obstacles} cellPx={cellPx} color={structureColor} />
          <Gates portals={portals} cellPx={cellPx} colors={gateColors} />
          <EdgeFade hidden={edgeHidden}>
            <SplitWalls grid={grid} cellPx={cellPx} orientationMode={orientationMode} p1OnRight={p1OnRight} seats={seats} colors={seatColors} strokeWidth={EDGE_STROKE_WIDTH} />
          </EdgeFade>
          {pickups.map((pickup) => (
            <PickupGlyph key={pickup.id} pickup={pickup} cellPx={cellPx} color={pickupColor} />
          ))}
          {riders.map(({ seat, motion, look }) => {
            // Out, it crashes as in every game (one who was suffocated bursts where it stands). The same
            // element while the rest ride on and once the round is over, so it plays once.
            if (look.out) return <Crash key={`crash-${seat}`} cell={look.out.crashCell ?? look.out.head} trail={trailCells(look.out)} color={look.color} cellPx={cellPx} />
            if (still) return <StillRider key={`still-${seat}`} player={still[seat]!} color={look.color} cellPx={cellPx} />
            return <Rider key={`rider-${seat}`} motion={motion} look={look} cellPx={cellPx} />
          })}
        </Canvas>
      </View>
    )
  }, [riders, seats, owner, grid, cellPx, obstacles, structureColor, portals, gateColors, orientationMode, p1OnRight, pickups, pickupColor, edgeHidden, still])
}

const NONE: readonly DrawnRider[] = []

// A rider's motion and look, then the next one's, and the scene with all of them: a component a rider,
// since a round can have two to four and hooks can't loop. `riders` lasts until one of them looks
// different.
function Riders({ before, ...board }: TurfBoardProps & { before: readonly DrawnRider[] }) {
  const { seats, players, colors, cellPx, tick, intervalMs, phase } = board
  const seat = seats[before.length]
  const player = players[seat]!
  const playing = phase === 'playing'
  const motion = useRiderMotion({ player, cellPx, tick, intervalMs, playing })
  const look = useRiderLook(player, colors[seat]!, playing)
  const riders = useMemo(() => [...before, { seat, motion, look }], [before, seat, motion, look])
  return riders.length < seats.length ? <Riders {...board} before={riders} /> : <Scene {...board} riders={riders} />
}

export function TurfBoard(props: TurfBoardProps) {
  return <Riders {...props} before={NONE} />
}

const styles = StyleSheet.create({
  container: { flex: 1 }
})
