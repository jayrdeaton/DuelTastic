import { useAutoPaperTheme } from '@rific/auto-paper'
import { useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { ONBOARDING_COUNTDOWN_STEP_MS, ONBOARDING_FADE_MS, ONBOARDING_GO_HOLD_MS } from '@/games/snake/constants/snake'
import { SNAKE_SOUNDS } from '@/games/snake/constants/sounds'
import { useSeatSplit } from '@/games/snake/hooks/useSeatSplit'
import { PlayerMap, SnakeId } from '@/games/snake/types'
import { isFarZone, zoneFor, zoneStyles } from '@/shared/match/playerZones'
import type { SeatToastSpot } from '@/shared/SeatToasters'
import { useGameSound } from '@/shared/useGameSound'

export interface OnboardingOverlayProps {
  onComplete: () => void
  // Drives the single-zone-vs-split decision below - NOT snakes.length. Vs CPU has two snakes on
  // the board but only one human ever watching/reading this overlay, so it gets the same one,
  // untinted-toward-a-second-seat full-board zone Solo does, as one person among a party's CPUs does;
  // only 2 Player and a party of two people or more need a zone for each real person, complete with the far side's own 180°-flipped
  // digit so it reads right-side-up from THEIR physical side of the device. Mirrors Trap's
  // OnboardingOverlay's identical humanPlayers-gated branch exactly (see that file's own comment) -
  // Snake's own earlier port of this file had collapsed the distinction into a 'solo'|'dual' mode
  // derived from snake COUNT instead of human count, which is what let Vs CPU wrongly inherit the
  // two-real-people split treatment.
  humanPlayers: readonly SnakeId[]
  // Each snake's color, the CPU's included (though only a person's zone is ever drawn).
  colors: PlayerMap<string>
  // 2 Player and a party: each seat's zone and reading angle (PlayScreen.tsx's seatSpots, from
  // seatToastSpots), the same spots its result card and unlock toasts use. On a phone that's the split
  // and turn below; at a computer everyone reads it upright.
  seatSpots?: PlayerMap<SeatToastSpot>
}

const COUNTDOWN_STAGES = ['3', '2', '1', 'GO!']

// A temporary UI layer over the board - not part of the Skia canvas (see SnakeBoard.tsx's own
// header comment). Ported from Trap's OnboardingOverlay.tsx: a "3, 2, 1, GO!" countdown that
// fades out and calls onComplete. Dropped relative to that version, per the build brief: round-
// history pips (no match-series/rematch concept in Snake) are gone entirely. One person's
// countdown is upright; with more people only the far side's digits turn, 180 face to face (seatSpots).
export default function OnboardingOverlay({ onComplete, humanPlayers, colors, seatSpots }: OnboardingOverlayProps) {
  const { fonts } = useAutoPaperTheme()
  const opacity = useSharedValue(1)
  const [stageIndex, setStageIndex] = useState(0)
  const split = useSeatSplit()

  const playCountdownTick = useGameSound(SNAKE_SOUNDS.countdownTick)
  const playCountdownGo = useGameSound(SNAKE_SOUNDS.countdownGo)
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

  // Solo, Vs CPU and one person among a party's CPUs all land here - see humanPlayers' own doc above for why snake count isn't
  // what gates this. Tinted in the lone human's own color (snake1 - see types/index.ts's own
  // "snake 1 is always the human" convention) rather than left plain, so this zone reads
  // consistently with the split below instead of looking like a different, simpler mode.
  if (humanPlayers.length === 1) {
    const color = colors[humanPlayers[0]]
    return (
      <Animated.View style={[StyleSheet.absoluteFill, animatedStyle]} pointerEvents='none'>
        <View style={[styles.zone, styles.zoneFull, { borderColor: color, backgroundColor: `${color}22` }]}>
          <Text style={[styles.countdown, { fontFamily: fonts.displayLarge.fontFamily }]}>{countdown}</Text>
        </View>
      </Animated.View>
    )
  }

  // Mirrors TouchInputLayer.tsx's own zone split exactly (both via zoneFor), so the countdown zones never
  // disagree with where a swipe actually registers. Without seatSpots, the far seats face to face read
  // their digit from across the table.
  const spotFor = (seat: SnakeId): SeatToastSpot => {
    const zone = zoneFor(seat, humanPlayers.length, split.orientationMode, split.p1OnRight)
    return seatSpots?.[seat] ?? { rotation: isFarZone(zone) ? 180 : 0, zone }
  }

  return (
    <Animated.View style={[StyleSheet.absoluteFill, animatedStyle]} pointerEvents='none'>
      {humanPlayers.map((seat) => {
        const { rotation, zone } = spotFor(seat)
        return (
          <View key={seat} style={[styles.zone, zoneStyles[zone], { borderColor: colors[seat], backgroundColor: `${colors[seat]}22` }]} testID={`countdown-${seat}`}>
            <Text style={[styles.countdown, { fontFamily: fonts.displayLarge.fontFamily }, rotation === 180 && styles.turned]}>{countdown}</Text>
          </View>
        )
      })}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  countdown: {
    color: '#FFFFFF',
    fontSize: 72,
    fontWeight: 'bold',
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { height: 2, width: 0 },
    textShadowRadius: 8
  },
  turned: { transform: [{ rotate: '180deg' }] },
  zone: {
    alignItems: 'center',
    borderStyle: 'dashed',
    borderWidth: 3,
    justifyContent: 'center',
    position: 'absolute'
  },
  // alignItems/justifyContent (centering the countdown digit) already come from `zone` itself -
  // this only needs to add the four edge insets `zone`'s own bare `position: 'absolute'` doesn't
  // supply on its own, same as the shared zoneStyles do for each part of the screen. Previously missing
  // these, which silently shrank the single-zone case (see
  // OnboardingOverlayProps' own humanPlayers doc) down to its content's own natural size instead of
  // filling the screen - never caught before because the old solo-only render path applied
  // StyleSheet.absoluteFill directly to the outer Animated.View instead of routing through `zone`.
  zoneFull: { bottom: 0, left: 0, right: 0, top: 0 }
})
