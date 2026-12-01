import { isFarZone, zoneFor } from '@/shared/match/playerZones'
import type { OrientationMode, Player, PlayerMap } from '@/shared/match/types'
import type { SeatToastSpot } from '@/shared/SeatToasters'

/** Where each person's countdown, round card and unlock toasts go (OnboardingOverlay, RoundOverDialog, SeatToasters), in a round two or more
 * people play, and where one person's OUT banner and toasts go in a party: the part of the window that's theirs, turned the way they read it.
 * On a phone or tablet that's where their touch zone is (zoneFor: a half of the face-to-face board for two of them, player 1 the bottom and
 * player 2 the top, a quarter for four), the far side turned across the table, whatever the window's shape. At a computer (`atComputer`, the
 * shell's useAtComputer) everyone reads it upright, and two people sit side by side: the left and right halves, player 1 on the left (WASD by
 * default) and player 2 on the right (the arrow keys). One person's is the bottom of the screen. `players` is the people, whoever else is in
 * the round. */
export function seatToastSpots(atComputer: boolean, boardOrientationMode: OrientationMode, p1OnRight: boolean, players: readonly Player[]): PlayerMap<SeatToastSpot> {
  const spots: Partial<Record<Player, SeatToastSpot>> = {}
  for (const player of players) {
    const zone = players.length === 1 ? 'bottom' : atComputer && players.length === 2 ? zoneFor(player, 2, 'sideBySide', false) : zoneFor(player, players.length, boardOrientationMode, p1OnRight)
    spots[player] = { rotation: !atComputer && isFarZone(zone) ? 180 : 0, zone }
  }
  return spots as PlayerMap<SeatToastSpot>
}
