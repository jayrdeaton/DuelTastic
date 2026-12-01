import { MONO_FONT } from '@tastic/hud'
import { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { ONBOARDING_COUNTDOWN_STEP_MS, ONBOARDING_FADE_MS, ONBOARDING_GO_HOLD_MS } from '@/shared/match/constants'
import { isFarZone, zoneFor, zoneStyles } from '@/shared/match/playerZones'
import RoundHistoryPips from '@/shared/match/RoundHistoryPips'
import { OrientationMode, Player, PlayerMap, RoundOutcome } from '@/shared/match/types'
import type { SeatToastSpot } from '@/shared/SeatToasters'
import { useGameSound } from '@/shared/useGameSound'

export interface OnboardingOverlayProps {
  orientationMode: OrientationMode
  // Only meaningful when orientationMode === 'sideBySide' - see GameBoard.tsx's identical prop.
  p1OnRight: boolean
  // 2 Player: each seat's half and reading angle (MatchOverlays' seatSpots), the same spots its
  // unlock toasts use. On a device that's this component's own split, player 2 turned 180 face to
  // face; at a computer it's the left and right halves, both upright, since the players sit side by
  // side there.
  seatSpots?: PlayerMap<SeatToastSpot>
  humanPlayers: readonly Player[]
  colors: PlayerMap<string>
  // Oldest first. Empty on the very first round's countdown - the pip row only renders once
  // there's a round to show, which is what makes it read as "games so far this rematch streak"
  // rather than a fixed piece of chrome.
  roundHistory: RoundOutcome[]
  onComplete: () => void
}

const COUNTDOWN_STAGES = ['3', '2', '1', 'GO!']

// A temporary UI layer over the board - not part of the Skia canvas (see PLAN.md). Each player's
// touch zone is tinted in their own color, a quiet hint of where their swipes will register
// (mirrors TouchInputLayer's own zones exactly: top/bottom for face-to-face, left/right for
// side-by-side, a party round's quarters) rather than a bold "P1"/"YOU" label - the zone shape alone already says where
// to touch. A "3, 2, 1, GO!" counts down inside each player's own zone - face-to-face's top zone
// gets its copy flipped 180°, matching the loadout's own rotated-P2-panel convention, so it reads
// right-side-up from that player's actual physical side of the device rather than upside-down.
// Solo (vs CPU) gets a single full-board zone - TouchInputLayer never splits the board when
// there's only one human to swipe on it. The whole thing fades out and calls onComplete.
export default function OnboardingOverlay({ orientationMode, p1OnRight, seatSpots, humanPlayers, colors, roundHistory, onComplete }: OnboardingOverlayProps) {
  const opacity = useSharedValue(1)
  const [stageIndex, setStageIndex] = useState(0)

  const playCountdownTick = useGameSound(require('../../../assets/sounds/countdownTick.wav'))
  const playCountdownGo = useGameSound(require('../../../assets/sounds/countdownGo.wav'))
  const soundRef = useRef({ playCountdownTick, playCountdownGo })
  useEffect(() => {
    soundRef.current = { playCountdownTick, playCountdownGo }
  }, [playCountdownTick, playCountdownGo])

  // Fires alongside every digit change, including the initial "3" on mount - kept as its own
  // effect (rather than folded into the mount-only timer effect below) so the countdown's own
  // scheduling stays untouched by which sound happens to play for a given stage.
  useEffect(() => {
    const isGo = stageIndex === COUNTDOWN_STAGES.length - 1
    if (isGo) soundRef.current.playCountdownGo()
    else soundRef.current.playCountdownTick()
  }, [stageIndex])

  useEffect(() => {
    const digitTimers = COUNTDOWN_STAGES.slice(1).map((_, i) => setTimeout(() => setStageIndex(i + 1), ONBOARDING_COUNTDOWN_STEP_MS * (i + 1)))
    const fadeTimer = setTimeout(
      () => {
        opacity.value = withTiming(0, { duration: ONBOARDING_FADE_MS }, (finished) => {
          if (finished) scheduleOnRN(onComplete)
        })
      },
      ONBOARDING_COUNTDOWN_STEP_MS * 3 + ONBOARDING_GO_HOLD_MS
    )
    return () => {
      digitTimers.forEach(clearTimeout)
      clearTimeout(fadeTimer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }))

  const countdown = COUNTDOWN_STAGES[stageIndex]
  // Without seatSpots, the far seats face to face read their digit from across the table.
  const spotFor = (player: Player): SeatToastSpot => {
    const zone = zoneFor(player, humanPlayers.length, orientationMode, p1OnRight)
    return seatSpots?.[player] ?? { rotation: isFarZone(zone) ? 180 : 0, zone }
  }

  return (
    <Animated.View style={[StyleSheet.absoluteFill, animatedStyle]} pointerEvents='none'>
      {humanPlayers.length === 1 ? (
        <View style={[styles.zone, styles.zoneFull, { borderColor: colors[humanPlayers[0]], backgroundColor: `${colors[humanPlayers[0]]}22` }]}>
          <Text style={styles.countdown}>{countdown}</Text>
          {/* Stacked in normal flow below the digit (rather than the absolutely-centered overlay
          used for the two-zone case below) since a solo zone's countdown is already dead-center -
          overlaying pips there would sit right on top of the digit instead of under it. */}
          {roundHistory.length > 0 && (
            <View style={styles.pipRowStacked}>
              <RoundHistoryPips roundHistory={roundHistory} colors={colors} />
            </View>
          )}
        </View>
      ) : (
        <>
          {humanPlayers.map((player) => {
            const { rotation, zone } = spotFor(player)
            return (
              <View key={player} style={[styles.zone, zoneStyles[zone], { borderColor: colors[player], backgroundColor: `${colors[player]}22` }]}>
                <Text style={[styles.countdown, rotation === 180 && styles.turned]}>{countdown}</Text>
              </View>
            )
          })}

          {roundHistory.length > 0 && (
            <View style={styles.pipRowWrap}>
              <RoundHistoryPips roundHistory={roundHistory} colors={colors} />
            </View>
          )}
        </>
      )}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  countdown: {
    color: '#FFFFFF',
    fontFamily: MONO_FONT,
    fontSize: 72,
    fontWeight: 'bold',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { height: 2, width: 0 },
    textShadowRadius: 8
  },
  // Solo zone only - the countdown digit and this row are both children of the same centered
  // zone, so this margin is what separates them instead of the digit's own line-height doing it.
  pipRowStacked: {
    marginTop: 16
  },
  // Absolutely centered over both player zones (rather than living inside either one) so it reads
  // as a shared, whole-screen indicator regardless of orientation mode - sitting right on the seam
  // between the two zones for face-to-face and side-by-side alike.
  pipRowWrap: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0
  },
  turned: { transform: [{ rotate: '180deg' }] },
  zone: {
    alignItems: 'center',
    borderStyle: 'dashed',
    borderWidth: 3,
    justifyContent: 'center',
    position: 'absolute'
  },
  zoneFull: { bottom: 0, left: 0, right: 0, top: 0 }
})
