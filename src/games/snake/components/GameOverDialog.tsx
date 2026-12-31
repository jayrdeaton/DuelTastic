import { getContrastColor, useAutoPaperTheme } from '@rific/auto-paper'
import { Button } from '@rific/feedback-press'
import { DialogHeader, overlayActionStyles, OverlayBackdrop, OverlayCard, useOverlayCardColors } from '@tastic/hud'
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import { Icon, Text } from 'react-native-paper'

import { useSeatSplit } from '@/games/snake/hooks/useSeatSplit'
import { PlayerMap, SnakeId } from '@/games/snake/types'
import { ordinal } from '@/shared/match/places'
import { isFarZone, zoneFor, zoneStyles } from '@/shared/match/playerZones'
import { useGoodMoment } from '@/shared/reviewPrompt'
import type { SeatToastSpot } from '@/shared/SeatToasters'

// A two-rival round's result from one seat's own perspective: the single Vs CPU card's (seat 1,
// the only human) or one 2 Player seat's card's (see GameOverSeatResult).
export type GameOverOutcome = 'win' | 'loss' | 'draw'

// Everything one 2 Player seat's own card shows, all from that seat's point of view: its result,
// its score against the other seat's, and its own bucket's best (see PlayScreen.tsx's seatStats).
export interface GameOverSeatResult {
  outcome: GameOverOutcome
  score: number
  opponentScore: number
  highScore: number
  isNewHighScore: boolean
  // The seat's snake color: tints its zone and its Play Again button.
  color: string
}

// Everything one seat's card shows after a party: where they came, 1 first, and their score. `shared` is
// a first place the last snakes to die shared, a draw between them.
export interface PartySeatResult {
  place: number
  shared: boolean
  score: number
  // The seat's snake color: tints its zone and its Play Again button.
  color: string
}

export interface GameOverDialogProps {
  score: number
  highScore: number
  isNewHighScore: boolean
  onRetry: () => void
  onHome: () => void
  // null/undefined renders the Solo framing (score + optional New High Score badge). Present
  // renders a win/loss/draw framing instead, still showing both scores.
  outcome?: GameOverOutcome | null
  opponentScore?: number
  // 2 Player only: present, it replaces the single card with one card per seat, each in that
  // seat's own zone and facing that seat (see the split branch below). score/highScore/
  // isNewHighScore/outcome/opponentScore above then go unused.
  seatResults?: Record<1 | 2, GameOverSeatResult>
  // A party's: the same, a card per person. One person among CPUs has the single card, upright in the
  // middle, as against the CPU.
  partyResults?: PlayerMap<PartySeatResult>
  // Where each person has a card, Play Again waits for everyone: `retryReady` is who has pressed theirs,
  // `onRequestRetry` one of them doing so. `onRetry` is the single card's, which acts at once.
  retryReady?: Partial<Record<SnakeId, boolean>>
  onRequestRetry?: (seat: SnakeId) => void
  // 2 Player and a party: each seat's zone and reading angle, the same spots its unlock toasts use
  // (PlayScreen.tsx's seatSpots, from seatToastSpots), so a player's card sits where their toasts do,
  // facing the same way. Without it the cards follow useSeatSplit, as OnboardingOverlay does.
  seatSpots?: PlayerMap<SeatToastSpot>
}

// The card's picture for a party's second and third place, as on the other games' RoundOverDialog.
const PLACE_ICONS: Record<number, string> = { 2: 'podium-silver', 3: 'podium-bronze' }

const seatsOf = (results: object) => Object.keys(results).map(Number) as SnakeId[]

// Styled after Trap's RoundOverDialog.tsx. Solo, Vs CPU and a party of CPUs but for one have one human, so they get its
// single centered card (icon + text + buttons). 2 Player is simultaneous split-screen, both players
// at the device at once, often face to face, so it gets the per-seat split instead: one card per
// seat in that seat's own zone, each telling its own player whether they won, with their own
// score and best, and its own Quit/Play Again. A party's three or four get the same split, each told
// the place they came and their score. With a card each, Play Again waits for everyone, as in every
// 2 Player game (Jay, 2026-12-27). A CPU has no card.
export function GameOverDialog({ score, highScore, isNewHighScore, onRetry, onHome, outcome, opponentScore, seatResults, partyResults, retryReady, onRequestRetry, seatSpots }: GameOverDialogProps) {
  const { colors } = useAutoPaperTheme()
  // Read unconditionally (hooks can't sit behind the branches below); only the split
  // ones use it.
  const { orientationMode, p1OnRight } = useSeatSplit()
  const { fg, fgMuted } = useOverlayCardColors()
  // A person's win counts toward asking for a rating (only people have a card), and playing alone a new high score.
  useGoodMoment(partyResults ? Object.values(partyResults).some((result) => result?.place === 1 && !result.shared) : seatResults ? Object.values(seatResults).some((result) => result.outcome === 'win') : outcome ? outcome === 'win' : isNewHighScore)
  // Quit is outlined, the fleet's secondary action (ConfirmDialog's Cancel), so Play Again is the one
  // filled button and the easier reach (see button ordering below, same as Trap's
  // RoundOverDialog Quit/Play Again pair). It used to be a fixed gray fill, which stopped matching once
  // the card took the theme's tinted surface. Its label is the card's own text color, not Paper's
  // default (the theme's primary), so neither seat's card shows a color that isn't its own (Jay,
  // 2026-10-20).

  // Seats 1's and 2's colors are the theme's; a party's 3 and 4 are their own, with black or white on them.
  const onColorFor = (seat: SnakeId, color: string) => (seat === 1 ? colors.onPrimary : seat === 2 ? colors.onSecondary : getContrastColor(color))

  // OnboardingOverlay's split and rotations exactly (both via zoneFor and seatSpots), so each card lands
  // where that seat's countdown and touch zone were, facing the same way.
  const people = Object.keys(partyResults ?? seatResults ?? {}).length
  const spotFor = (seat: SnakeId): SeatToastSpot => {
    const zone = zoneFor(seat, people, orientationMode, p1OnRight)
    return seatSpots?.[seat] ?? { rotation: isFarZone(zone) ? 180 : 0, zone }
  }

  // One seat's card in its own zone: what happened to it, `children` saying how it did, and its buttons.
  const renderCard = (seat: SnakeId, { text, icon, color }: { text: string; icon: string; color: string }, seatColor: string, retry: { label: string; disabled?: boolean; onPress: () => void }, children: ReactNode) => {
    const { rotation, zone } = spotFor(seat)
    return (
      <View key={seat} style={[styles.zone, zoneStyles[zone], { borderColor: seatColor, backgroundColor: `${seatColor}22` }]} testID={`seat-result-${seat}`}>
        <OverlayCard style={[styles.zoneCard, rotation === 180 && styles.turned]}>
          <DialogHeader icon={icon} title={text} color={color} />
          {children}
          {/* hud's action row, as in ConfirmDialog: Quit (outlined) on the left and Play Again (filled in
          the seat's color) on the right, side by side, wrapping to a stack only on a card too narrow
          for both. Side by side keeps the card short, leaving room in the half for that seat's unlock
          toasts (Jay, 2026-10-20). */}
          <View style={overlayActionStyles.actions}>
            <Button mode='outlined' onPress={onHome} style={overlayActionStyles.actionButton} textColor={fg}>
              Quit
            </Button>
            <Button mode='contained' disabled={retry.disabled} onPress={retry.onPress} style={overlayActionStyles.actionButton} buttonColor={seatColor} textColor={onColorFor(seat, seatColor)}>
              {retry.label}
            </Button>
          </View>
        </OverlayCard>
      </View>
    )
  }

  // One person's Play Again: spent once pressed, until the others press theirs.
  const retryFor = (seat: SnakeId) => {
    const ready = retryReady?.[seat] ?? false
    return { label: ready ? 'Waiting…' : 'Play Again', disabled: ready, onPress: () => onRequestRetry?.(seat) }
  }

  const scoreColumn = (label: string, value: number) => (
    <View style={styles.scoreColumn}>
      <Text variant='labelSmall' style={{ color: fgMuted }}>
        {label}
      </Text>
      <Text variant='headlineSmall' style={{ color: fg }}>
        {value}
      </Text>
    </View>
  )

  // How one seat did in a party: its place, or YOU WIN! or DRAW for first.
  const partyResult = ({ place, shared, color }: PartySeatResult) => (place > 1 ? { color: fgMuted, icon: PLACE_ICONS[place] ?? 'skull-outline', text: ordinal(place) } : shared ? { color: fgMuted, icon: 'handshake-outline', text: 'DRAW' } : { color, icon: 'trophy', text: 'YOU WIN!' })

  if (partyResults) {
    const seats = seatsOf(partyResults)
    if (seats.length === 1) {
      const [seat] = seats
      const result = partyResults[seat]!
      const { text, icon, color } = partyResult(result)
      return (
        <OverlayBackdrop style={styles.backdrop}>
          <OverlayCard style={styles.card}>
            <DialogHeader icon={icon} title={text} color={color} />
            {scoreColumn('SCORE', result.score)}
            <View style={overlayActionStyles.actions}>
              <Button mode='outlined' onPress={onHome} style={overlayActionStyles.actionButton} textColor={fg}>
                Quit
              </Button>
              <Button mode='contained' onPress={() => onRequestRetry?.(seat)} style={overlayActionStyles.actionButton} buttonColor={result.color} textColor={onColorFor(seat, result.color)}>
                Play Again
              </Button>
            </View>
          </OverlayCard>
        </OverlayBackdrop>
      )
    }
    return (
      <OverlayBackdrop>
        {seats.map((seat) => {
          const result = partyResults[seat]!
          return renderCard(seat, partyResult(result), result.color, retryFor(seat), scoreColumn('SCORE', result.score))
        })}
      </OverlayBackdrop>
    )
  }

  if (seatResults) {
    return (
      <OverlayBackdrop>
        {([1, 2] as const).map((seat) => {
          const result = seatResults[seat]
          const { text, icon, color } = result.outcome === 'win' ? { color: result.color, icon: 'trophy', text: 'YOU WIN!' } : result.outcome === 'draw' ? { color: fgMuted, icon: 'handshake-outline', text: 'DRAW' } : { color: fgMuted, icon: 'skull-outline', text: 'YOU LOSE!' }
          return renderCard(
            seat,
            { text, icon, color },
            result.color,
            retryFor(seat),
            <>
              <View style={styles.scoreRow}>
                {scoreColumn('YOU', result.score)}
                {scoreColumn('OPPONENT', result.opponentScore)}
              </View>
              {result.isNewHighScore ? (
                <View style={styles.zoneHighScoreBadge}>
                  <Icon source='trophy-award' size={16} color={result.color} />
                  <Text variant='labelSmall' style={{ color: result.color }}>
                    New High Score!
                  </Text>
                </View>
              ) : (
                <Text variant='bodySmall' style={{ color: fgMuted }}>
                  BEST {result.highScore}
                </Text>
              )}
            </>
          )
        })}
      </OverlayBackdrop>
    )
  }

  const solo = outcome === null || outcome === undefined
  const { text, icon, color } = solo ? { color: fgMuted, icon: 'skull-outline', text: 'GAME OVER' } : outcome === 'win' ? { color: colors.primary, icon: 'trophy', text: 'YOU WIN!' } : outcome === 'draw' ? { color: fgMuted, icon: 'handshake-outline', text: 'DRAW' } : { color: fgMuted, icon: 'skull-outline', text: 'YOU LOSE!' }

  return (
    <OverlayBackdrop style={styles.backdrop}>
      <OverlayCard style={styles.card}>
        <DialogHeader icon={icon} title={text} color={color} />

        {solo ? (
          <Text variant='displaySmall' style={[styles.soloScore, { color: fg }]}>
            {score}
          </Text>
        ) : (
          <View style={styles.scoreRow}>
            <View style={styles.scoreColumn}>
              <Text variant='labelSmall' style={{ color: fgMuted }}>
                YOU
              </Text>
              <Text variant='headlineMedium' style={{ color: fg }}>
                {score}
              </Text>
            </View>
            <View style={styles.scoreColumn}>
              <Text variant='labelSmall' style={{ color: fgMuted }}>
                OPPONENT
              </Text>
              <Text variant='headlineMedium' style={{ color: fg }}>
                {opponentScore ?? 0}
              </Text>
            </View>
          </View>
        )}

        {isNewHighScore ? (
          <View style={styles.highScoreBadge}>
            <Icon source='trophy-award' size={16} color={colors.secondary} />
            <Text variant='labelSmall' style={{ color: colors.secondary }}>
              New High Score!
            </Text>
          </View>
        ) : (
          <Text variant='bodySmall' style={{ color: fgMuted }}>
            BEST {highScore}
          </Text>
        )}

        {/* hud's action row, as in ConfirmDialog: Quit (outlined) on the left, Play Again (filled) on the
        right, side by side, as on the 2 Player seat cards above (Jay, 2026-10-20). */}
        <View style={overlayActionStyles.actions}>
          <Button mode='outlined' onPress={onHome} style={overlayActionStyles.actionButton} textColor={fg}>
            Quit
          </Button>
          <Button mode='contained' onPress={onRetry} style={overlayActionStyles.actionButton} buttonColor={colors.primary} textColor={colors.onPrimary}>
            Play Again
          </Button>
        </View>
      </OverlayCard>
    </OverlayBackdrop>
  )
}

const styles = StyleSheet.create({
  // The single card, as ConfirmDialog's: room from the screen's edges, and the card's full width
  // allowance (OverlayCard's maxWidth, 360) so its action row has room to sit side by side.
  backdrop: { paddingHorizontal: 24 },
  card: { width: '100%' },
  highScoreBadge: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    marginTop: -8
  },
  scoreColumn: {
    alignItems: 'center',
    gap: 2
  },
  scoreRow: {
    flexDirection: 'row',
    gap: 32
  },
  // displaySmall's own line-height leaves slack above the glyphs that the card's flex `gap` stacks on
  // top of: this claws it back.
  soloScore: { fontWeight: 'bold', marginTop: -8 },
  turned: { transform: [{ rotate: '180deg' }] },
  // The per-seat split's zones are the shared zoneStyles, as RoundOverDialog's are. A seat's zone is half
  // the screen, or a quarter for four, and overflow: 'hidden' clips an extreme case at the zone's edge
  // instead of letting two cards overlap at the seam.
  // The padding keeps a full-width seat card off the zone's dashed edge.
  zone: {
    alignItems: 'center',
    borderStyle: 'dashed',
    borderWidth: 3,
    justifyContent: 'center',
    overflow: 'hidden',
    paddingHorizontal: 16,
    position: 'absolute'
  },
  // A seat's card has the single card's buttons (`button`, Paper's full 40pt height) so each seat
  // gets the same size target. They used to be 130 wide with the label margin cut to 4 (about 28pt
  // tall), too small to hit reliably (Jay, 2026-10-17). Its gaps and padding are trimmed from the
  // single card's because this card also carries both scores and the best, so it stays under half of
  // an iPhone SE's 667pt screen. The header is the single card's, hud's compact DialogHeader.
  // The full width allowance (OverlayCard's maxWidth, 360), as ConfirmDialog's card takes, so the
  // action row has room to sit side by side: sized to its content the card would be as narrow as
  // one button and the row would wrap.
  zoneCard: {
    gap: 8,
    padding: 18,
    width: '100%'
  },
  zoneHighScoreBadge: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4
  }
})
