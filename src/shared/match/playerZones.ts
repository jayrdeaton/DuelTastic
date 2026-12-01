import { StyleSheet } from 'react-native'

import { OrientationMode, Player } from '@/shared/match/types'

export type ZoneSide = 'top' | 'bottom' | 'left' | 'right'

// The part of the screen a person plays from: a half for one of two, a quarter for one of four (or the whole
// far half, for seat 2 of three). However many CPUs are in the round with them: it's the people who need the room.
export type Zone = ZoneSide | 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight'

// The single source of truth for the top/bottom (face-to-face) or left/right (side-by-side) split
// independently hand-rolled in GameBoard.tsx's wallPath, TouchInputLayer.tsx's p1ZoneStyle/
// p2ZoneStyle, OnboardingOverlay.tsx's p1Zone/p2Zone, and RoundOverDialog.tsx's p1Zone/p2Zone - all
// four need to agree exactly on which player is where, or the wall, the touch zones, the countdown
// tint, and the result dialog would each draw a different split. grid.ts's own startingStateFor
// computes the analogous "which zone" answer for spawn placement using the identical decision tree.
//
// Face-to-face: player 1 is assumed to be the device's owner, so they always get the near/bottom
// zone; player 2 gets the far/top zone, regardless of p1OnRight (meaningless on this axis).
// Side-by-side (and web's shared layout): whichever player p1OnRight says is currently on the
// right gets the right zone - see useOrientationState for which physical rotation
// direction puts P1 there.
export function zoneSideFor(player: Player, orientationMode: OrientationMode, p1OnRight: boolean): ZoneSide {
  if (orientationMode === 'faceToFace') return player === 2 ? 'top' : 'bottom'
  const onRight = player === 1 ? p1OnRight : !p1OnRight
  return onRight ? 'right' : 'left'
}

// Three or four people's: two to a side round a tablet lying on a table, each in a quarter of the screen, seats 1
// and 3 on the near side and 4 and 2 on the far one, so seats 1 and 2 stay across from each other as in
// 2 Player and the layout is the same turned 180 degrees. With three, seat 2 has the far side to itself.
// Also where a party round's riders start, and whose wall and readout each corner's are, CPUs' too.
// The same quarters at a computer, whatever the window's shape.
const PARTY_ZONES: Record<Player, Zone> = { 1: 'bottomLeft', 2: 'topRight', 3: 'bottomRight', 4: 'topLeft' }

function partyZoneFor(player: Player, of: number): Zone {
  return player === 2 && of === 3 ? 'top' : PARTY_ZONES[player]
}

// The zone of one of `of` people (seats 1 to `of`), in every round two or more of them play; or of one of a
// party's `of` riders, for what goes by where they start.
export function zoneFor(player: Player, of: number, orientationMode: OrientationMode, p1OnRight: boolean): Zone {
  return of > 2 ? partyZoneFor(player, of) : zoneSideFor(player, orientationMode, p1OnRight)
}

// Whether a zone is on the far side of a screen lying between its players: who sits there reads it turned
// 180 degrees.
export function isFarZone(zone: Zone): boolean {
  return zone === 'top' || zone === 'topLeft' || zone === 'topRight'
}

// Which of `people`'s zone a point is in, as fractions of the screen across and down.
export function seatAt(x: number, y: number, people: number, orientationMode: OrientationMode, p1OnRight: boolean): Player {
  const seats = ([1, 2, 3, 4] as const).slice(0, people)
  const inside = (zone: Zone) => {
    const { left, top, right, bottom } = ZONE_RECTS[zone]
    return x >= left && (x < right || right === 1) && y >= top && (y < bottom || bottom === 1)
  }
  return seats.find((seat) => inside(zoneFor(seat, people, orientationMode, p1OnRight))) ?? 1
}

// Each zone's edges, as fractions of the screen across and down.
export const ZONE_RECTS: Record<Zone, { left: number; top: number; right: number; bottom: number }> = {
  top: { left: 0, top: 0, right: 1, bottom: 0.5 },
  bottom: { left: 0, top: 0.5, right: 1, bottom: 1 },
  left: { left: 0, top: 0, right: 0.5, bottom: 1 },
  right: { left: 0.5, top: 0, right: 1, bottom: 1 },
  topLeft: { left: 0, top: 0, right: 0.5, bottom: 0.5 },
  topRight: { left: 0.5, top: 0, right: 1, bottom: 0.5 },
  bottomLeft: { left: 0, top: 0.5, right: 0.5, bottom: 1 },
  bottomRight: { left: 0.5, top: 0.5, right: 1, bottom: 1 }
}

// The same as styles, for a View laid over the screen: a touch zone, a countdown's tint, a result card's
// half. Percentages rather than measured pixels, so nothing has to wait for a layout.
export const zoneStyles = StyleSheet.create({
  bottom: { bottom: 0, left: 0, position: 'absolute', right: 0, top: '50%' },
  bottomLeft: { bottom: 0, left: 0, position: 'absolute', right: '50%', top: '50%' },
  bottomRight: { bottom: 0, left: '50%', position: 'absolute', right: 0, top: '50%' },
  left: { bottom: 0, left: 0, position: 'absolute', right: '50%', top: 0 },
  right: { bottom: 0, left: '50%', position: 'absolute', right: 0, top: 0 },
  top: { bottom: '50%', left: 0, position: 'absolute', right: 0, top: 0 },
  topLeft: { bottom: '50%', left: 0, position: 'absolute', right: '50%', top: 0 },
  topRight: { bottom: '50%', left: '50%', position: 'absolute', right: 0, top: 0 }
})
