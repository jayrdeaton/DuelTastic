import { getContrastColor, useAutoPaperTheme } from '@rific/auto-paper'
import { Button } from '@rific/feedback-press'
import { overlayActionStyles, OverlayBackdrop, OverlayCard, useOverlayCardColors } from '@tastic/hud'
import { StyleSheet, View } from 'react-native'
import { Icon, Text } from 'react-native-paper'

import { ordinal } from '@/shared/match/places'
import { isFarZone, zoneFor, zoneStyles } from '@/shared/match/playerZones'
import { GameMode, OrientationMode, Player, PlayerMap, RoundOutcome } from '@/shared/match/types'
import type { SeatToastSpot } from '@/shared/SeatToasters'

export interface RoundOverDialogProps {
  orientationMode: OrientationMode
  // Only meaningful when orientationMode === 'sideBySide' - see GameBoard.tsx's identical prop.
  p1OnRight: boolean
  // 2 Player: each seat's half and reading angle (MatchOverlays' seatSpots), the same spots its
  // unlock toasts use. On a device that's this component's own split, player 2's card turned 180
  // face to face; at a computer it's the left and right halves, both upright, since the players sit
  // side by side there. Only the card turns, never the zone, which stays the shape of
  // TouchInputLayer's matching hit zone.
  seatSpots?: PlayerMap<SeatToastSpot>
  humanPlayers: readonly Player[]
  gameMode: GameMode
  outcome: RoundOutcome
  colors: PlayerMap<string>
  // Whether each human has already pressed Rematch this round-over - GameRound owns the actual
  // "both agreed" logic (it fires the real rematch once every human player's entry is true); this
  // component only reflects that state back per player and reports taps upward.
  rematchReady: Partial<Record<Player, boolean>>
  onRequestRematch: (player: Player) => void
  onQuit: () => void
}

// The card's picture for a party's second and third place.
const PLACE_ICONS: Record<number, string> = { 2: 'podium-silver', 3: 'podium-bronze' }

// vsCpu gets the original single, centered dialog (only one human to address, and the CPU always
// "agrees" to a rematch instantly - see GameRound's readiness effect, which needs just player 1).
// Two-player mode instead splits into each player's own zone - same top/bottom (face-to-face,
// P2's zone rotated 180° so it reads right-side-up from their side of the device) or left/right
// (side-by-side, ordered by p1OnRight) split OnboardingOverlay already uses for its countdown -
// so "YOU WIN!"/"YOU LOSE!" and each player's own Rematch/Quit always face the player they're for. A party
// round gives each of its people a card in their own area, the same way.
export default function RoundOverDialog({ orientationMode, p1OnRight, seatSpots, humanPlayers, gameMode, outcome, colors, rematchReady, onRequestRematch, onQuit }: RoundOverDialogProps) {
  const { colors: themeColors } = useAutoPaperTheme()
  // Quit's outlined label is fg, the card's own text color, not Paper's default (the theme's
  // primary), so neither seat's card shows another seat's color (Jay, 2026-10-20).
  const { fg, fgMuted } = useOverlayCardColors()
  // Seats 1's and 2's colors are the theme's; a party's 3 and 4 are their own, with black or white on them.
  const onColorFor = (player: Player) => (player === 1 ? themeColors.onPrimary : player === 2 ? themeColors.onSecondary : getContrastColor(colors[player]!))
  // Quit is outlined, the fleet's secondary action (ConfirmDialog's Cancel), so it never reads as a
  // second filled button beside Play Again, which fills with colors[player]: two filled buttons in one
  // color on player 2's card read as "too much of one color" (Jay). It used to be a fixed gray fill,
  // which stopped matching once the card took the theme's tinted surface.

  // Text/icon/color as seen from `player`'s own perspective - the only one of the three (win/lose/
  // draw) that's symmetric between the two players is the draw case.
  const perspective = (player: Player) => {
    // A party's card gives everyone but the winner (or the seats a draw is between) their place.
    const place = outcome.places?.[player]
    if (place !== undefined && place > 1) return { text: ordinal(place), icon: PLACE_ICONS[place] ?? 'emoticon-sad-outline', color: fgMuted }
    if (outcome.type === 'draw') return { text: 'DRAW', icon: 'handshake-outline', color: fgMuted }
    if (outcome.winner === player) return { text: 'YOU WIN!', icon: 'trophy', color: colors[player] }
    // This player lost - vsCpu keeps its existing "CPU WINS!" copy (matching the CPU's own robot
    // icon elsewhere) rather than a generic "YOU LOSE!", which would misname who actually won.
    if (gameMode === 'vsCpu') return { text: 'CPU WINS!', icon: 'robot', color: fgMuted }
    return { text: 'YOU LOSE!', icon: 'emoticon-sad-outline', color: fgMuted }
  }

  if (humanPlayers.length === 1) {
    const player = humanPlayers[0]
    const { text, icon, color } = perspective(player)
    const ready = rematchReady[player] ?? false
    return (
      <OverlayBackdrop style={styles.backdrop}>
        <OverlayCard style={styles.singleCard}>
          <Icon source={icon} size={64} color={color} />
          <Text variant='headlineLarge' style={[styles.overlayTitle, { color }]}>
            {text}
          </Text>
          {/* hud's action row, as in ConfirmDialog: Quit (outlined) on the left, Play Again (filled) on the
          right, side by side, as on the 2 Player cards below (Jay, 2026-10-20). */}
          <View style={overlayActionStyles.actions}>
            <Button mode='outlined' onPress={onQuit} style={overlayActionStyles.actionButton} textColor={fg}>
              Quit
            </Button>
            <Button mode='contained' disabled={ready} onPress={() => onRequestRematch(player)} style={overlayActionStyles.actionButton} buttonColor={colors[player]} textColor={onColorFor(player)}>
              {ready ? 'Waiting…' : 'Play Again'}
            </Button>
          </View>
        </OverlayCard>
      </OverlayBackdrop>
    )
  }

  // Matches OnboardingOverlay's identical split exactly (both via zoneFor), so a player's zone never
  // swaps sides between the countdown and this dialog. Without seatSpots, the far seats face to face
  // read their card from across the table.
  const spotFor = (player: Player): SeatToastSpot => {
    const zone = zoneFor(player, humanPlayers.length, orientationMode, p1OnRight)
    return seatSpots?.[player] ?? { rotation: isFarZone(zone) && orientationMode === 'faceToFace' ? 180 : 0, zone }
  }

  const renderCard = (player: Player) => {
    const { text, icon, color } = perspective(player)
    const ready = rematchReady[player] ?? false
    const cardRotation = spotFor(player).rotation
    // The same card as the solo dialog above, so each seat's card is as big and as easy to hit as
    // vsCpu's. It used to be a compact version (28pt icon, 130x28 buttons), far too small (Jay,
    // 2026-10-16). Worst case it's under 302pt tall (its size when it also carried a one-line unlock
    // badge, since moved to toasts): under half of an iPhone SE's 667pt screen. Unlocks are toasts in
    // each seat's half (SeatToasters).
    return (
      <OverlayCard style={[styles.seatCard, cardRotation % 360 !== 0 && { transform: [{ rotate: `${cardRotation}deg` }] }]}>
        <Icon source={icon} size={64} color={color} />
        <Text variant='headlineLarge' style={[styles.overlayTitle, { color }]}>
          {text}
        </Text>
        {/* hud's action row, as in ConfirmDialog: Quit (outlined) on the left and Play Again (filled in
        this player's color) on the right, side by side, wrapping to a stack only on a card too narrow
        for both. Side by side keeps the card short, leaving room in the half for this player's unlock
        toasts (Jay, 2026-10-20). Play Again still waits for both players (Waiting… until the other
        presses theirs). */}
        <View style={overlayActionStyles.actions}>
          <Button mode='outlined' onPress={onQuit} style={overlayActionStyles.actionButton} textColor={fg}>
            Quit
          </Button>
          <Button mode='contained' disabled={ready} onPress={() => onRequestRematch(player)} style={overlayActionStyles.actionButton} buttonColor={colors[player]} textColor={onColorFor(player)}>
            {ready ? 'Waiting…' : 'Play Again'}
          </Button>
        </View>
      </OverlayCard>
    )
  }

  return (
    <OverlayBackdrop>
      {humanPlayers.map((player) => (
        <View key={player} style={[styles.zone, zoneStyles[spotFor(player).zone], { borderColor: colors[player], backgroundColor: `${colors[player]}22` }]} testID={`round-over-${player}`}>
          {renderCard(player)}
        </View>
      ))}
    </OverlayBackdrop>
  )
}

const styles = StyleSheet.create({
  // The single card, as ConfirmDialog's: room from the screen's edges, and the card's full width
  // allowance (OverlayCard's maxWidth, 360) so its action row has room to sit side by side.
  backdrop: { paddingHorizontal: 24 },
  // headlineLarge/headlineSmall's own line-height leaves slack under the glyphs that the flex `gap`
  // above stacks on top of - this claws it back, same fix MatchOverlays' own dialogs already use.
  overlayTitle: { fontWeight: 'bold', marginBottom: -8 },
  // A player's own card in their half: the full width allowance (OverlayCard's maxWidth, 360), as
  // ConfirmDialog's card takes, so the action row has room to sit side by side; sized to its content
  // the card would be as narrow as one button and the row would wrap.
  seatCard: { width: '100%' },
  singleCard: { width: '100%' },
  zone: {
    alignItems: 'center',
    borderStyle: 'dashed',
    borderWidth: 3,
    justifyContent: 'center',
    // A per-player zone is exactly half the screen. The card fits half of a 667pt screen (see
    // renderCard), but this is the backstop for anything shorter: clipping at this zone's own edge
    // reads as a minor crop, instead of the two zones' cards spilling into and visibly overlapping
    // each other right at the shared seam.
    overflow: 'hidden',
    // Keeps a full-width card off the half's dashed edge.
    paddingHorizontal: 16,
    position: 'absolute'
  }
})
