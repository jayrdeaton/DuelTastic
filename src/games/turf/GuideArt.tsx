import { useAutoPaperTheme } from '@rific/auto-paper'
import { StyleSheet, View } from 'react-native'
import { Icon } from 'react-native-paper'

import { usePickedColors } from '@/shared/playerColors'

import { TURF_TRAIL_OPACITY } from './constants'

// Turf's picture for its How to Play cards: player 1's ground (a filled square), the trail looping
// out from it and back, and the rider's head on its way home. Drawn as the board draws them: solid
// ground and a lighter trail (TURF_TRAIL_OPACITY), its pieces meeting edge to edge so no corner is
// drawn twice. Plain Views, like Trap's own GuideArt, so it costs nothing to mount over Home.
// In player 1's color as picked.
export function GuideTurfClaim() {
  const { primary } = usePickedColors()
  return (
    <View accessible accessibilityLabel='A trail looping out from a square of ground and back' style={styles.stage}>
      <View style={[styles.ground, { backgroundColor: primary }]} />
      <View style={[styles.trailUp, { backgroundColor: primary }]} />
      <View style={[styles.trailAcross, { backgroundColor: primary }]} />
      <View style={[styles.trailDown, { backgroundColor: primary }]} />
      <View style={[styles.head, { backgroundColor: primary }]} />
    </View>
  )
}

// Player 1 riding into player 2's trail while player 2 is out on it: the cut.
export function GuideTurfCut() {
  const { colors } = useAutoPaperTheme()
  const { primary, secondary } = usePickedColors()
  return (
    <View accessible accessibilityLabel="A rider cutting an opponent's trail" style={styles.stage}>
      <View style={[styles.cutGround, { backgroundColor: secondary }]} />
      <View style={[styles.cutTrail, { backgroundColor: secondary }]} />
      <View style={[styles.cutHead, { backgroundColor: secondary }]} />
      <View style={[styles.cutterTrail, { backgroundColor: primary }]} />
      <View style={styles.cut}>
        <Icon source='close-thick' size={30} color={colors.error} />
      </View>
    </View>
  )
}

const TRAIL = 6

const styles = StyleSheet.create({
  cut: {
    left: 63,
    position: 'absolute',
    top: 38
  },
  cutGround: {
    borderRadius: 4,
    height: 36,
    left: 8,
    position: 'absolute',
    top: 36,
    width: 30
  },
  cutHead: {
    borderRadius: 7,
    height: 14,
    left: 130,
    position: 'absolute',
    top: 47,
    width: 14
  },
  cutTrail: {
    height: TRAIL,
    left: 38,
    opacity: TURF_TRAIL_OPACITY,
    position: 'absolute',
    top: 51,
    width: 96
  },
  cutterTrail: {
    height: 40,
    left: 75,
    opacity: TURF_TRAIL_OPACITY,
    position: 'absolute',
    top: 64,
    width: TRAIL
  },
  ground: {
    borderRadius: 4,
    height: 44,
    left: 20,
    position: 'absolute',
    top: 52,
    width: 52
  },
  head: {
    borderRadius: 7,
    height: 14,
    left: 117,
    position: 'absolute',
    top: 66,
    width: 14
  },
  stage: {
    height: 108,
    width: 156
  },
  trailAcross: {
    height: TRAIL,
    left: 60,
    opacity: TURF_TRAIL_OPACITY,
    position: 'absolute',
    top: 14,
    width: 67
  },
  trailDown: {
    height: 48,
    left: 121,
    opacity: TURF_TRAIL_OPACITY,
    position: 'absolute',
    top: 14 + TRAIL,
    width: TRAIL
  },
  trailUp: {
    height: 38,
    left: 60,
    opacity: TURF_TRAIL_OPACITY,
    position: 'absolute',
    top: 14 + TRAIL,
    width: TRAIL
  }
})
