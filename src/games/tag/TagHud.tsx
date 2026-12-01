import { MONO_FONT } from '@tastic/hud'
import { memo } from 'react'
import { StyleSheet, Text, View } from 'react-native'

import { HeldPowerup } from '@/shared/HeldPowerup'
import { PartyCorner } from '@/shared/match/PartyCorner'
import type { Player, PlayerMap } from '@/shared/match/types'

import { TAG_POWERUP_ICONS } from './constants'
import type { TagPowerup, TagRule } from './types'

export interface TagHudProps {
  it: Player
  // Whole seconds each seat has spent as It, for Least Time It's running totals.
  itSeconds1: number
  itSeconds2: number
  rule: TagRule
  // Whole seconds left, so the badges only change when the clock does.
  secondsLeft: number
  colors: PlayerMap<string>
  // The seats with a person in them: each gets a badge at its own edge of the board, seat 2's turned
  // to face it across the table. Against the CPU only seat 1 has one.
  humanPlayers: readonly Player[]
  // What each rider is holding, shown while powerups are on: in a person's badge, and on its own at
  // the CPU's edge.
  held1: TagPowerup | null
  held2: TagPowerup | null
  powerupsOn: boolean
  // MatchScreen's safe-area insets: all zero unless the round plays under them (Full Screen), when each
  // badge moves in by them, clear of the Dynamic Island, notch and home indicator.
  insets: { top: number; bottom: number }
}

// How far each badge sits in from its edge of the board (plus the safe-area insets in Full Screen).
const EDGE_GAP = 8

const SEATS = [1, 2] as const

const Held = ({ powerup }: { powerup: TagPowerup | null }) => <HeldPowerup icon={powerup && TAG_POWERUP_ICONS[powerup]} />

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

// "IT", filled with the player's color, or "RUN".
function Status({ isIt, color }: { isIt: boolean; color: string }) {
  return (
    <View style={[styles.status, isIt && { backgroundColor: color }]}>
      <Text style={[styles.text, styles.statusText]}>{isIt ? 'IT' : 'RUN'}</Text>
    </View>
  )
}

function Badge({ seat, it, itSeconds1, itSeconds2, rule, secondsLeft, colors, held1, held2, powerupsOn }: Omit<TagHudProps, 'humanPlayers' | 'insets'> & { seat: 1 | 2 }) {
  const them = seat === 1 ? 2 : 1
  const seconds = (s: 1 | 2) => `${s === 1 ? itSeconds1 : itSeconds2}s`
  const held = seat === 1 ? held1 : held2
  return (
    <View style={styles.badge}>
      <Status isIt={seat === it} color={colors[seat]} />
      {rule === 'leastIt' && (
        <>
          <View style={[styles.dot, { backgroundColor: colors[seat] }]} />
          <Text style={[styles.text, styles.own]}>{seconds(seat)}</Text>
          <View style={[styles.dot, { backgroundColor: colors[them] }]} />
          <Text style={styles.text}>{seconds(them)}</Text>
        </>
      )}
      <Text style={[styles.text, styles.clock]}>{clock(secondsLeft)}</Text>
      {powerupsOn && <Held powerup={held} />}
    </View>
  )
}

// Whether each player is It or running, the clock, on Least Time It each one's time as It, and what
// they're holding, at the player's own edge, in a round for two. Drawn over the board but never in the
// way of a swipe.
//
// Memoized, and handed only what it shows: the round renders on every step.
export const TagHud = memo(function TagHud({ humanPlayers, insets, ...rest }: TagHudProps) {
  return (
    <>
      {SEATS.map((seat) => {
        const human = humanPlayers.includes(seat)
        if (!human && !rest.powerupsOn) return null
        return (
          <View key={seat} pointerEvents='none' style={seat === 1 ? [styles.bottom, { bottom: EDGE_GAP + insets.bottom }] : [styles.top, { top: EDGE_GAP + insets.top }]}>
            {human ? (
              <Badge seat={seat} {...rest} />
            ) : (
              <View style={styles.badge}>
                <View style={[styles.dot, { backgroundColor: rest.colors[seat] }]} />
                <Held powerup={seat === 1 ? rest.held1 : rest.held2} />
              </View>
            )}
          </View>
        )
      })}
    </>
  )
})

export interface TagCornerProps {
  seat: Player
  // Every seat in the round.
  seatCount: number
  // The seats with a person in them: a CPU's badge doesn't turn to face anyone.
  humanPlayers: readonly Player[]
  color: string
  isIt: boolean
  // Whole seconds the player has spent as It, on Least Time It. Null in Hot Potato, which doesn't count
  // them.
  itSeconds: number | null
  // Whole seconds left of the heat, or of the round on Least Time It.
  secondsLeft: number
  held: TagPowerup | null
  powerupsOn: boolean
  // MatchScreen's safe-area insets, as for TagHud.
  insets: { top: number; right: number; bottom: number; left: number }
}

// A party round's badge for one player, a CPU too, in their corner of the board (PartyCorner): whether
// they're It or running, their own time as It on Least Time It, the clock, and what they're holding.
//
// Memoized, and handed only what it shows, like TagHud.
export const TagCorner = memo(function TagCorner({ seat, seatCount, humanPlayers, color, isIt, itSeconds, secondsLeft, held, powerupsOn, insets }: TagCornerProps) {
  return (
    <PartyCorner seat={seat} seatCount={seatCount} humanPlayers={humanPlayers} insets={insets}>
      <View style={styles.badge}>
        <Status isIt={isIt} color={color} />
        {itSeconds !== null && (
          <>
            <View style={[styles.dot, { backgroundColor: color }]} />
            <Text style={[styles.text, styles.own]}>{`${itSeconds}s`}</Text>
          </>
        )}
        <Text style={[styles.text, styles.clock]}>{clock(secondsLeft)}</Text>
        {powerupsOn && <Held powerup={held} />}
      </View>
    </PartyCorner>
  )
})

const styles = StyleSheet.create({
  // The same translucent chip as Turf's and Trap's badges.
  badge: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.28)',
    borderColor: 'rgba(255,255,255,0.18)',
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    height: 28,
    paddingHorizontal: 4
  },
  bottom: { alignItems: 'center', left: 0, position: 'absolute', right: 0 },
  clock: { marginHorizontal: 4, opacity: 0.8 },
  dot: { borderRadius: 4, height: 8, width: 8 },
  own: { fontWeight: '700' },
  // "IT" fills with the player's color; "RUN" sits on the badge's own background.
  status: { alignItems: 'center', borderColor: 'rgba(255,255,255,0.3)', borderRadius: 10, borderWidth: 1, height: 20, justifyContent: 'center', minWidth: 40, paddingHorizontal: 6 },
  statusText: { fontWeight: '700' },
  text: { color: 'rgba(255,255,255,0.9)', fontFamily: MONO_FONT, fontSize: 13 },
  top: { alignItems: 'center', left: 0, position: 'absolute', right: 0, transform: [{ rotate: '180deg' }] }
})
