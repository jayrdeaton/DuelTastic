import { MONO_FONT } from '@tastic/hud'
import { memo } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import { SNAKE_POWERUP_ICONS } from '@/games/snake/constants/snake'
import { Places, PlayerMap, SnakeId, SnakePowerupType } from '@/games/snake/types'
import { HeldPowerup } from '@/shared/HeldPowerup'
import { PartyCorner } from '@/shared/match/PartyCorner'

export interface SnakePartyHudProps {
  seats: readonly SnakeId[]
  // The people in it: a CPU's badge reads toward player 1.
  humanPlayers: readonly SnakeId[]
  // Whether people sit at both ends of the screen (PartyCorner).
  faceToFace: boolean
  // Each the same object from one render to the next until something in it changes, since the badges are
  // memoized (see SnakePartyHud).
  scores: PlayerMap<number>
  held: PlayerMap<SnakePowerupType | null>
  colors: PlayerMap<string>
  out: Places
  // Whether there's anything to hold.
  powerupsOn: boolean
  insets: { top: number; right: number; bottom: number; left: number }
}

// A party's badges, one at each player's own corner of the board and turned to face them (PartyCorner): their
// score, and what they're holding while powerups are on, the CPU's included. A snake that's out keeps its score, dimmed, and holds nothing.
//
// Memoized, and handed only what it draws: the game renders on every step.
export const SnakePartyHud = memo(function SnakePartyHud({ seats, humanPlayers, faceToFace, scores, held, colors, out, powerupsOn, insets }: SnakePartyHudProps) {
  return seats.map((seat) => {
    const holding = out[seat] ? null : held[seat]!
    return (
      <PartyCorner key={seat} seat={seat} seatCount={seats.length} humanPlayers={humanPlayers} faceToFace={faceToFace} insets={insets}>
        <View style={[styles.badge, out[seat] !== undefined && styles.out]}>
          <View style={[styles.dot, { backgroundColor: colors[seat] }]} />
          <Text style={styles.score}>{scores[seat]}</Text>
          {powerupsOn && <HeldPowerup icon={holding && SNAKE_POWERUP_ICONS[holding]} />}
        </View>
      </PartyCorner>
    )
  })
})

const styles = StyleSheet.create({
  // The same translucent chip as Turf's and Tag's badges.
  badge: {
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
  dot: { borderRadius: 4, height: 8, width: 8 },
  out: { opacity: 0.45 },
  score: { color: 'rgba(255,255,255,0.9)', fontFamily: MONO_FONT, fontSize: 13, fontWeight: '700' }
})
