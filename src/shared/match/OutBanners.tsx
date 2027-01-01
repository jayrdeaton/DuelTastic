import { MONO_FONT } from '@tastic/hud'
import { StyleSheet, View } from 'react-native'
import { Text } from 'react-native-paper'

import { ordinal } from '@/shared/match/places'
import { isFarZone, zoneStyles } from '@/shared/match/playerZones'
import type { Places, Player, PlayerMap } from '@/shared/match/types'
import type { SeatToastSpot } from '@/shared/SeatToasters'

export interface OutBannersProps {
  // The seats that are out of the round so far, and the place each took.
  out: Places
  // Each person's, none for a CPU.
  seatSpots: PlayerMap<SeatToastSpot>
  colors: PlayerMap<string>
}

// A party round's seats that are out, while the rest play on: OUT and the place it took, in that player's
// own area and turned to face them (seatToastSpots, as their countdown and card). At their edge of the
// screen rather than the middle of it, and see-through, since the others still ride through it,
// and never in the way of a touch. The edge is in the player's color and the words are white: in light mode
// a red or blue place all but vanished on the gray (1.2:1).
export function OutBanners({ out, seatSpots, colors }: OutBannersProps) {
  return (Object.keys(out).map(Number) as Player[]).map((player) => {
    const spot = seatSpots[player]
    // A CPU's: nobody to tell.
    if (!spot) return null
    const { rotation, zone } = spot
    return (
      <View key={player} pointerEvents='none' style={[styles.zone, zoneStyles[zone], isFarZone(zone) && styles.far]} testID={`out-${player}`}>
        <View style={[styles.banner, { borderColor: colors[player] }, rotation === 180 && styles.turned]}>
          <Text style={styles.out}>OUT</Text>
          <Text style={styles.place}>{ordinal(out[player]!)}</Text>
        </View>
      </View>
    )
  })
}

const styles = StyleSheet.create({
  banner: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 16, borderWidth: 2, paddingHorizontal: 20, paddingVertical: 8 },
  far: { justifyContent: 'flex-start' },
  out: { color: '#FFFFFF', fontFamily: MONO_FONT, fontSize: 28, fontWeight: 'bold', letterSpacing: 4 },
  place: { color: '#FFFFFF', fontFamily: MONO_FONT, fontSize: 16, fontWeight: 'bold', letterSpacing: 2 },
  turned: { transform: [{ rotate: '180deg' }] },
  zone: { alignItems: 'center', justifyContent: 'flex-end', padding: 24 }
})
