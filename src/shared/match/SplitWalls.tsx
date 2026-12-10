import { Group, Path, Skia, type SkPath } from '@shopify/react-native-skia'
import type { GridSize } from '@tastic/grid'
import { type ReactNode, useEffect, useMemo } from 'react'
import { useSharedValue, withTiming } from 'react-native-reanimated'

import { ZONE_RECTS, zoneFor } from './playerZones'
import { EDGE_FADE_MS } from './seatAreas'
import type { OrientationMode, Player, PlayerMap } from './types'

// One seat's share of the board's edge: the part of it that runs along their own zone, so the walls say
// whose end is whose. The line's middle, half its stroke in from the edge, so all of it is on the board: along
// the edge itself the canvas cut off the outer half, which left next to nothing of a wall at the screen's own
// edge (Jay, 2026-12-01).
export function splitWallPoints(grid: GridSize, cellPx: number, strokeWidth: number, orientationMode: OrientationMode, p1OnRight: boolean, seat: Player, seatCount = 2): [number, number][] {
  const width = grid.cols * cellPx
  const height = grid.rows * cellPx
  const zone = ZONE_RECTS[zoneFor(seat, seatCount, orientationMode, p1OnRight)]
  const inset = strokeWidth / 2
  const left = zone.left === 0 ? inset : zone.left * width
  const right = zone.right === 1 ? width - inset : zone.right * width
  const top = zone.top === 0 ? inset : zone.top * height
  const bottom = zone.bottom === 1 ? height - inset : zone.bottom * height
  // Clockwise from the zone's bottom left: each side that's on the board's edge, joined where two meet.
  const sides: { on: boolean; from: [number, number]; to: [number, number] }[] = [
    { on: zone.left === 0, from: [left, bottom], to: [left, top] },
    { on: zone.top === 0, from: [left, top], to: [right, top] },
    { on: zone.right === 1, from: [right, top], to: [right, bottom] },
    { on: zone.bottom === 1, from: [right, bottom], to: [left, bottom] }
  ]
  // Starting after a side that isn't on the edge (a zone always has one), so the stroke is one piece.
  const first = sides.findIndex((side, i) => side.on && !sides[(i + 3) % 4].on)
  const points: [number, number][] = []
  for (let i = 0; i < 4; i++) {
    const side = sides[(first + i) % 4]
    if (!side.on) break
    if (i === 0) points.push(side.from)
    points.push(side.to)
  }
  return points
}

function wallPath(points: readonly [number, number][]): SkPath {
  const path = Skia.PathBuilder.Make()
  points.forEach(([x, y], i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)))
  return path.detach()
}

export interface SplitWallsProps {
  grid: GridSize
  cellPx: number
  orientationMode: OrientationMode
  p1OnRight: boolean
  // Every seat in the round.
  seats: readonly Player[]
  colors: PlayerMap<string>
  strokeWidth: number
}

// The board's edge, each seat's share of it in their color.
export function SplitWalls({ grid, cellPx, orientationMode, p1OnRight, seats, colors, strokeWidth }: SplitWallsProps) {
  const paths = useMemo(() => seats.map((seat) => wallPath(splitWallPoints(grid, cellPx, strokeWidth, orientationMode, p1OnRight, seat, seats.length))), [grid, cellPx, strokeWidth, orientationMode, p1OnRight, seats])
  return (
    <>
      {seats.map((seat, i) => (
        <Path key={seat} path={paths[i]} style='stroke' strokeWidth={strokeWidth} color={colors[seat]} />
      ))}
    </>
  )
}

// The board's colored edge, faded out while `hidden` (the players' dashed areas are up, seatAreasShown)
// and back in when it isn't, rather than popping off and on.
export function EdgeFade({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  const opacity = useSharedValue(hidden ? 0 : 1)
  useEffect(() => {
    opacity.set(withTiming(hidden ? 0 : 1, { duration: EDGE_FADE_MS }))
  }, [hidden, opacity])
  return <Group opacity={opacity}>{children}</Group>
}
