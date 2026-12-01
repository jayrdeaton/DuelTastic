import { useAutoPaperTheme } from '@rific/auto-paper'
import { Button } from '@rific/feedback-press'
import { OverlayBackdrop, OverlayCard, useOverlayCardColors } from '@tastic/hud'
import { StyleSheet, View } from 'react-native'
import { Icon, Text } from 'react-native-paper'

import RoundHistoryPips from '@/shared/match/RoundHistoryPips'
import { GameMode, Player, PlayerMap, RoundOutcome } from '@/shared/match/types'

export interface MatchOverDialogProps {
  // Oldest first - same array MatchScreen already tracks across rematches. Whatever
  // round was in progress when a Quit ended the match is already included: onRoundOutcome fires
  // the instant a round's phase reaches 'roundOver', before its own dialog (let alone this one) is
  // even shown.
  roundHistory: RoundOutcome[]
  // Every seat in the match, the CPU's included.
  seats: readonly Player[]
  // The ones the CPU has.
  cpuSeats: readonly Player[]
  colors: PlayerMap<string>
  // Seat -> saved profile name, only for seats that had one selected - falls back to the existing
  // P1/P2/YOU/CPU labels below when absent, so this stays fully optional.
  profileNames?: Partial<Record<Player, string>>
  gameMode: GameMode
  onExit: () => void
}

// Shown once either player quits from the round-over dialog (see RoundOverDialog) - "it's over"
// covers every round played this streak, not just the one that just finished, so this tallies the
// whole roundHistory rather than repeating that last round's own outcome. One shared, unrotated
// dialog (matching MatchOverlays' quit-confirmation dialog) rather than RoundOverDialog's
// per-player split - there's no decision left for either player to make here, just a result to
// read before backing out to the menu.
export default function MatchOverDialog({ roundHistory, seats, cpuSeats, colors, profileNames = {}, gameMode, onExit }: MatchOverDialogProps) {
  const { colors: themeColors } = useAutoPaperTheme()
  const { fg } = useOverlayCardColors()

  const winsOf = (seat: Player) => roundHistory.filter((r) => r.type === 'win' && r.winner === seat).length
  const draws = roundHistory.filter((r) => r.type === 'draw').length
  const most = Math.max(...seats.map(winsOf))
  const leaders = seats.filter((seat) => winsOf(seat) === most)
  const matchWinner: Player | null = leaders.length === 1 ? leaders[0] : null

  // profileNames only ever has an entry for a seat with an actual saved profile selected - falls
  // back to the existing P1/P2/YOU/CPU copy otherwise, so the common no-profile case is unchanged.
  // Seat 1's vsCpu fallback ('YOU') is second-person ("YOU WIN"); a substituted profile name is
  // third-person ("ALICE WINS"), same as every other label here - only that one case's grammar
  // actually changes when a name is substituted in.
  const labelOf = (seat: Player) => profileNames[seat] ?? (cpuSeats.includes(seat) ? (cpuSeats.length === 1 ? 'CPU' : `CPU ${seat}`) : gameMode === 'vsCpu' ? 'YOU' : `P${seat}`)
  const title = matchWinner === null ? 'MATCH TIED' : `${labelOf(matchWinner)} ${gameMode === 'vsCpu' && matchWinner === 1 && !profileNames[1] ? 'WIN' : 'WINS'} THE MATCH!`
  const icon = matchWinner === null ? 'handshake-outline' : cpuSeats.includes(matchWinner) ? 'robot' : 'trophy'
  const titleColor = matchWinner === null ? fg : colors[matchWinner]

  const score = (seat: Player) => (
    <View key={seat} style={styles.scoreSide}>
      <Text style={[styles.scoreLabel, { color: colors[seat] }]}>{labelOf(seat)}</Text>
      <Text style={[styles.scoreValue, { color: colors[seat] }]}>{winsOf(seat)}</Text>
    </View>
  )
  // Draws sit between two seats' scores, and after three's or four's.
  const beforeDraws = seats.length === 2 ? seats.slice(0, 1) : seats
  const afterDraws = seats.slice(beforeDraws.length)

  return (
    <OverlayBackdrop>
      <OverlayCard>
        <Icon source={icon} size={64} color={titleColor} />
        <Text variant='headlineLarge' style={[styles.overlayTitle, { color: titleColor }]}>
          {title}
        </Text>
        <View style={styles.scoreRow}>
          {beforeDraws.map(score)}
          {draws > 0 && (
            <View style={styles.scoreSide}>
              <Text style={[styles.scoreLabel, { color: fg }]}>DRAWS</Text>
              <Text style={[styles.scoreValue, { color: fg }]}>{draws}</Text>
            </View>
          )}
          {afterDraws.map(score)}
        </View>
        <RoundHistoryPips roundHistory={roundHistory} colors={colors} />
        <Button mode='contained' onPress={onExit} style={styles.overlayButton} buttonColor={themeColors.primary} textColor={themeColors.onPrimary}>
          Quit
        </Button>
      </OverlayCard>
    </OverlayBackdrop>
  )
}

const styles = StyleSheet.create({
  overlayButton: { width: 160 },
  // Uppercased via style rather than baked into the title string itself, so a mixed-case profile
  // name substituted into "{name} WINS THE MATCH!" always reads in the same case as the rest of the
  // sentence instead of visually breaking the flow.
  overlayTitle: { fontWeight: 'bold', marginBottom: -8, textAlign: 'center', textTransform: 'uppercase' },
  scoreLabel: { fontSize: 12, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  scoreRow: { alignItems: 'flex-end', flexDirection: 'row', gap: 24 },
  scoreSide: { alignItems: 'center', gap: 2 },
  scoreValue: { fontSize: 32, fontWeight: 'bold' }
})
