import { useAtComputer } from '@tastic/shell'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'

import { DESKTOP_CHIP_BAND } from '@/shared/match/constants'
import { isFarZone, zoneFor } from '@/shared/match/playerZones'
import type { Player } from '@/shared/match/types'

const EDGE_PAD = 8

export interface PartyCornerProps {
  seat: Player
  // Every seat in the round.
  seatCount: number
  // The people in it: a CPU's corner reads toward player 1.
  humanPlayers: readonly Player[]
  // The safe area the board runs under, zero where it stops short of it (MatchRoundProps.safeAreaInsetsPx).
  insets: { top: number; right: number; bottom: number; left: number }
  // Whether people sit at both ends of the screen. Left out, two or more do but at a computer; a game that also
  // seats two side by side (Snake, in a wide window) says.
  faceToFace?: boolean
  children: ReactNode
}

// Where one rider's own readout sits in a party round (their score, the clock, the powerup they hold): the
// corner of the board in the quarter they start in, turned to face the person it's for. Seat 2 of three, who
// has the whole far side, keeps the corner they'd have as one of four. Where nobody's at the far end everyone
// reads it upright, and the top corners clear the back and settings chips, which are in them then.
export function PartyCorner({ seat, seatCount, humanPlayers, insets, faceToFace, children }: PartyCornerProps) {
  const atComputer = useAtComputer()
  const across = faceToFace ?? (humanPlayers.length > 1 && !atComputer)
  const zone = zoneFor(seat, seatCount, 'faceToFace', true)
  const far = isFarZone(zone)
  const left = zone === 'topLeft' || zone === 'bottomLeft'
  const place = {
    ...(far ? { top: EDGE_PAD + insets.top + (across ? 0 : DESKTOP_CHIP_BAND) } : { bottom: EDGE_PAD + insets.bottom }),
    ...(left ? { left: EDGE_PAD + insets.left } : { right: EDGE_PAD + insets.right })
  }
  return (
    <View pointerEvents='none' style={[styles.corner, place, far && across && humanPlayers.includes(seat) && styles.turned]} testID={`corner-${seat}`}>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  corner: { position: 'absolute' },
  turned: { transform: [{ rotate: '180deg' }] }
})
