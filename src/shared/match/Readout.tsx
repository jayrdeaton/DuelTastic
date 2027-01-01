import { MONO_FONT } from '@tastic/hud'
import { MATCH_CHIPS_FADE_MS, useAtComputer } from '@tastic/shell'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'

import { HeldPowerup } from '@/shared/HeldPowerup'
import { type BoardFit, boardScale, drawnSize } from '@/shared/match/boardFit'
import { BoardFrame } from '@/shared/match/BoardFrame'
import { isFarZone, zoneFor } from '@/shared/match/playerZones'
import type { OrientationMode, Player, PlayerMap } from '@/shared/match/types'
import { useColorShades } from '@/shared/playerColors'

// Every game's readouts, in every mode: one small pill for each player in their own corner of the board, what
// they're holding first (while powerups are on), then how they're doing. One component for the pack (Jay,
// 2026-12-09), where Trap and Snake had a round badge with only the powerup in it, Turf and Tag a pill at each
// player's edge, and a party round each game's own corner badge. A pill fades while a rider's head is under it
// or beside it, so it never hides anyone (useReadoutCover).

export type ReadoutCorner = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight'

export interface Insets {
  top: number
  right: number
  bottom: number
  left: number
}

export interface ReadoutRect {
  x: number
  y: number
  width: number
  height: number
}

// A rider's head, in the board's own pixels (a cell's middle).
export interface ReadoutHead {
  x: number
  y: number
}

// How far a pill sits in from its corner (plus the safe-area insets in Full Screen).
const EDGE_GAP = 8
// How faint a pill goes while a head is under it, and how long it takes.
export const READOUT_COVERED_OPACITY = 0.2
const READOUT_FADE_MS = 250
// How close to a pill a head counts as under it, past its own cell: the head glides a cell behind the
// step, so a pill fades just before a rider gets there.
const COVER_MARGIN = 8

// Which corner a player's readout is in: in a party the corner of the quarter they start in, seat 2 of three
// (who has the whole far side) keeping the one they'd have as one of four; in a round for two seat 1 at the
// near end and seat 2 at the far one, at the sides their halves are on side by side.
export function readoutCorner(seat: Player, seatCount: number, orientationMode: OrientationMode, p1OnRight: boolean): ReadoutCorner {
  if (seatCount > 2) {
    const zone = zoneFor(seat, seatCount, 'faceToFace', true)
    const left = zone === 'topLeft' || zone === 'bottomLeft'
    if (isFarZone(zone)) return left ? 'topLeft' : 'topRight'
    return left ? 'bottomLeft' : 'bottomRight'
  }
  const flipped = orientationMode === 'sideBySide' && p1OnRight
  if (seat === 1) return flipped ? 'bottomRight' : 'bottomLeft'
  return flipped ? 'topLeft' : 'topRight'
}

// The readouts a head is under or beside: each rect against each head mapped from the board onto the screen
// (boardStyle's scale, about the board's middle, which is the middle of the area the readouts are laid out in:
// BoardFrame's, the board as drawn).
export function coveredSeats(fit: BoardFit, area: { width: number; height: number } | null, rects: Partial<Record<Player, ReadoutRect>>, heads: readonly ReadoutHead[]): Player[] {
  if (!area) return []
  const { width, height, scaleX, scaleY } = boardScale(fit)
  const margin = fit.cellPx * Math.min(scaleX, scaleY) + COVER_MARGIN
  const points = heads.map(({ x, y }) => ({ x: area.width / 2 + (x - width / 2) * scaleX, y: area.height / 2 + (y - height / 2) * scaleY }))
  const seats: Player[] = []
  for (const [key, rect] of Object.entries(rects)) {
    if (!rect) continue
    const under = points.some(({ x, y }) => x >= rect.x - margin && x <= rect.x + rect.width + margin && y >= rect.y - margin && y <= rect.y + rect.height + margin)
    if (under) seats.push(Number(key) as Player)
  }
  return seats.sort()
}

// The middle of a cell, in the board's own pixels.
export function headAt(cell: { x: number; y: number }, cellPx: number): ReadoutHead {
  return { x: (cell.x + 0.5) * cellPx, y: (cell.y + 0.5) * cellPx }
}

// Which readouts a head is under, worked out every render from where the readouts are laid out (each reports its
// rect, and ReadoutLayer the area's size) and the riders' heads. `covered` is the same object until one changes,
// so a memoized readout only renders again when its own fade does.
export function useReadoutCover(fit: BoardFit, heads: readonly ReadoutHead[]) {
  const [area, setArea] = useState<{ width: number; height: number } | null>(null)
  const [rects, setRects] = useState<Partial<Record<Player, ReadoutRect>>>({})
  const onArea = useCallback((e: LayoutChangeEvent) => {
    // Read off the event now: React may run the updater later, after the event is recycled.
    const { width, height } = e.nativeEvent.layout
    setArea((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }))
  }, [])
  const onRect = useCallback((seat: Player, rect: ReadoutRect) => {
    setRects((prev) => {
      const old = prev[seat]
      return old && old.x === rect.x && old.y === rect.y && old.width === rect.width && old.height === rect.height ? prev : { ...prev, [seat]: rect }
    })
  }, [])
  const key = coveredSeats(fit, area, rects, heads).join(',')
  const covered = useMemo(() => Object.fromEntries(key ? key.split(',').map((seat) => [Number(seat), true]) : []) as PlayerMap<boolean>, [key])
  return { covered, onRect, onArea }
}

// What a readout says, past the player's color and what they're holding.
export type ReadoutContent = Pick<ReadoutProps, 'status' | 'statusFilled' | 'score' | 'place' | 'clock'>

export interface ReadoutsProps {
  // Hidden during the countdown, whose dashed areas say whose end is whose.
  shown: boolean
  // How the board is drawn (boardStyle's), and where each rider's head is on it: a readout fades under one.
  fit: BoardFit
  heads: readonly ReadoutHead[]
  seats: readonly Player[]
  humanPlayers: readonly Player[]
  orientationMode: OrientationMode
  p1OnRight: boolean
  faceToFace?: boolean
  // Whether the back and settings chips sit beside the board rather than over its top corners, so a top readout
  // needn't make way for them. Left out, at a computer, where MatchScreen pads the board in clear of them.
  chipsBeside?: boolean
  // Whether the back and settings chips are up (between rounds, and at a computer always): the shell's
  // MatchChips is drawn with playing={!chipsUp}. A top readout under them fades out meanwhile.
  chipsUp: boolean
  insets: Insets
  colors: PlayerMap<string>
  // The seats out of a party round so far: dimmed, holding nothing.
  out: Partial<Record<Player, number>>
  powerupsOn: boolean
  heldIcon: (seat: Player) => string | null
  // What a seat's readout says: its own score, never another's (Jay, 2026-12-10: every corner its own score).
  content: (seat: Player) => ReadoutContent
}

// Every seat's readout in a round, in the corners of the board as drawn (BoardFrame), letting every touch
// through. Every seat has one, a CPU's included, with its own score. Not memoized: it reads the heads every step,
// and each Readout in it is.
export function Readouts({ shown, fit, heads, seats, humanPlayers, orientationMode, p1OnRight, faceToFace, chipsBeside, chipsUp, insets, colors, out, powerupsOn, heldIcon, content }: ReadoutsProps) {
  const { covered, onRect, onArea } = useReadoutCover(fit, heads)
  const atComputer = useAtComputer()
  const beside = chipsBeside ?? atComputer
  const { width, height } = drawnSize(fit)
  return (
    <BoardFrame width={width} height={height} onLayout={onArea} testID='readouts'>
      {shown &&
        seats.map((seat) => {
          return <Readout key={seat} seat={seat} seatCount={seats.length} humanPlayers={humanPlayers} orientationMode={orientationMode} p1OnRight={p1OnRight} faceToFace={faceToFace} chipsBeside={beside} chipsUp={chipsUp} insets={insets} covered={covered[seat] === true} onRect={onRect} out={out[seat] !== undefined} powerupsOn={powerupsOn} heldIcon={out[seat] === undefined ? heldIcon(seat) : null} color={colors[seat]!} {...content(seat)} />
        })}
    </BoardFrame>
  )
}

export interface ReadoutProps {
  seat: Player
  // Every seat in the round, and the people in it: a CPU's readout reads toward player 1.
  seatCount: number
  humanPlayers: readonly Player[]
  // How a round for two splits (the countdown's and the touch zones' split).
  orientationMode: OrientationMode
  p1OnRight: boolean
  // Whether people sit at both ends of the screen. Left out, two or more do but at a computer; Snake, which
  // also seats two side by side in a wide window, says.
  faceToFace?: boolean
  // The back and settings chips are beside the board, not over its top corners (ReadoutsProps.chipsBeside).
  chipsBeside?: boolean
  // The back and settings chips are up (ReadoutsProps.chipsUp).
  chipsUp: boolean
  // The safe area the board runs under, zero where it stops short of it (MatchRoundProps.safeAreaInsetsPx).
  insets: Insets
  // A head is under it or beside it (useReadoutCover): it fades.
  covered: boolean
  onRect: (seat: Player, rect: ReadoutRect) => void
  // Out of a party round: kept, dimmed.
  out?: boolean
  // While powerups are on, the held powerup's slot comes first, empty until one's picked up.
  powerupsOn: boolean
  heldIcon: string | null
  color: string
  // "IT" or "RUN" in Tag, filled with the player's color while it's theirs.
  status?: string
  statusFilled?: boolean
  // The player's own score, bold, beside their color.
  score?: string
  // Where they stand in a party round ("2nd").
  place?: string
  // The round's clock, "1:05".
  clock?: string
}

// One player's readout. Memoized, and handed only what it shows: the round renders on every step.
export const Readout = memo(function Readout({ seat, seatCount, humanPlayers, orientationMode, p1OnRight, faceToFace, chipsBeside, chipsUp, insets, covered, onRect, out, powerupsOn, heldIcon, color, status, statusFilled, score, place, clock }: ReadoutProps) {
  const atComputer = useAtComputer()
  const { onFill } = useColorShades()
  const across = faceToFace ?? (humanPlayers.length > 1 && !atComputer)
  const corner = readoutCorner(seat, seatCount, orientationMode, p1OnRight)
  const top = corner === 'topLeft' || corner === 'topRight'
  const left = corner === 'topLeft' || corner === 'bottomLeft'
  // Every readout sits in its own corner, the top ones as far in as the bottom ones (Jay, 2026-12-15; until then a
  // top one dropped below the chips wherever nobody's at the far end). There the back and settings chips share the
  // top corners, faded out while a round is ridden, so a top readout fades out while they're up and back as they
  // go: the two take turns with the corner rather than overlap.
  const underChips = top && !across && !chipsBeside
  const makingWay = underChips && chipsUp
  const spot = {
    ...(top ? { top: EDGE_GAP + insets.top } : { bottom: EDGE_GAP + insets.bottom }),
    ...(left ? { left: EDGE_GAP + insets.left } : { right: EDGE_GAP + insets.right })
  }
  // Turned to face a person across the table.
  const turned = top && across && humanPlayers.includes(seat)

  const target = makingWay ? 0 : covered ? READOUT_COVERED_OPACITY : 1
  const opacity = useSharedValue(target)
  // Making way for the chips takes as long as their own fade; a head passing, its own.
  const madeWay = useRef(makingWay)
  useEffect(() => {
    const duration = makingWay !== madeWay.current ? MATCH_CHIPS_FADE_MS : READOUT_FADE_MS
    madeWay.current = makingWay
    opacity.set(withTiming(target, { duration }))
  }, [makingWay, target, opacity])
  const fade = useAnimatedStyle(() => ({ opacity: opacity.get() }))

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { x, y, width, height } = e.nativeEvent.layout
      onRect(seat, { x, y, width, height })
    },
    [onRect, seat]
  )

  return (
    <Animated.View pointerEvents='none' onLayout={handleLayout} style={[styles.spot, spot, turned && styles.turned, fade]} testID={`readout-${seat}`}>
      <View style={[styles.pill, (powerupsOn || status !== undefined) && styles.roundStart, out && styles.out]}>
        {powerupsOn && <HeldPowerup icon={heldIcon} />}
        {status !== undefined && (
          <View style={[styles.status, statusFilled && { backgroundColor: color }]}>
            <Text style={[styles.text, styles.own, statusFilled && { color: onFill(color) }]}>{status}</Text>
          </View>
        )}
        <View style={[styles.dot, { backgroundColor: color }]} />
        {score !== undefined && <Text style={[styles.text, styles.own]}>{score}</Text>}
        {place !== undefined && <Text style={styles.text}>{place}</Text>}
        {clock !== undefined && <Text style={[styles.text, styles.clock]}>{clock}</Text>}
      </View>
    </Animated.View>
  )
})

// "1:05".
export function clockText(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const styles = StyleSheet.create({
  clock: { marginLeft: 2, opacity: 0.8 },
  dot: { borderRadius: 4, height: 8, width: 8 },
  out: { opacity: 0.45 },
  own: { fontWeight: '700' },
  // A translucent chip, quiet beside the board.
  pill: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderColor: 'rgba(255,255,255,0.18)',
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    height: 28,
    paddingHorizontal: 10
  },
  // The held slot or Tag's status, round, sits as close to the pill's round end as the slot is to its rim.
  roundStart: { paddingLeft: 4 },
  spot: { position: 'absolute' },
  // Tag's "IT" fills with the player's color; "RUN" sits on the pill's own background.
  status: { alignItems: 'center', borderColor: 'rgba(255,255,255,0.3)', borderRadius: 10, borderWidth: 1, height: 20, justifyContent: 'center', minWidth: 40, paddingHorizontal: 6 },
  text: { color: 'rgba(255,255,255,0.9)', fontFamily: MONO_FONT, fontSize: 13 },
  turned: { transform: [{ rotate: '180deg' }] }
})
