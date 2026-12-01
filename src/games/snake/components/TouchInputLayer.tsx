import { callWorkletCallback, useWorkletCallback } from '@rific/core'
import { useVibration } from '@rific/feedback-press'
import { applyControlInversion, isEffectiveTurn } from '@tastic/input'
import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { SharedValue, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { SNAKE_SOUNDS } from '@/games/snake/constants/sounds'
import { useSeatSplit } from '@/games/snake/hooks/useSeatSplit'
import { Direction, Places, PlayerMap, SnakeId } from '@/games/snake/types'
import { resolveTurnIntent, TAP_MAX_DISTANCE } from '@/games/snake/utils/turnIntent'
import { zoneFor, zoneStyles } from '@/shared/match/playerZones'
import { useGameSound } from '@/shared/useGameSound'

export interface TouchInputLayerProps {
  // Keyed off the HUMANS, not the snakes: a lone human (Solo, Vs CPU, or among a party's CPUs) gets the
  // whole board as one swipe/drag zone, and 2 Player and a party split it into a zone per person. Vs CPU used to get the
  // two-seat split and silently dropped every swipe or drag that started in the CPU's half (2026-09-24,
  // found while writing the how-to-play guide's "Your snake turns the way you swipe").
  humanPlayers: readonly SnakeId[]
  enabled: boolean
  onTurn: (snakeId: SnakeId, direction: Direction) => void
  // Fires on a stationary tap (composed alongside the pan below, not a separate zone - see
  // makeSnakeGesture's own comment). Always safe to wire regardless of whether powerups are even
  // enabled this round: activate() itself no-ops when the snake holds nothing (see
  // snakeEngine.ts's applySnakePowerupActivation).
  onActivate: (snakeId: SnakeId) => void
  // Whether each seat's own controls are currently Mesmerized (see types/index.ts's
  // SnakeControlEffect) - a mesmerized seat's resolved swipe direction is inverted before onTurn
  // ever sees it, mirroring Trap's identical TouchInputLayer prop. Read through latestRef
  // (see below), never a gesture dependency, so a mid-touch mesmerize landing or expiring can
  // never force RNGH to tear down and re-attach an in-progress gesture's native recognizer.
  controlInverted: PlayerMap<boolean>
  // Each snake's current (committed) heading, straight from game state - used to gate the turn
  // sound/haptic on isEffectiveTurn, so continuing straight or reversing 180° (both of which
  // applySnakeTurnIntent silently no-ops in snakeEngine.ts) doesn't fire feedback for a turn that
  // never actually happens. Mirrors Trap's identical TouchInputLayer prop exactly.
  currentDirections: PlayerMap<Direction>
  // A party's snakes that are out: their zones steer nothing, and make no sound or buzz, while the rest
  // play on.
  out?: Places
}

// One person's drag, read/written from the UI-thread gesture worklets below (never touched from JS) so a
// whole continuous touch can be tracked without bouncing through React state. `base` is the translation
// (relative to the gesture's own onStart) at which the *current* segment began; `lastDirection` is the
// most recent direction recognized within this touch.
interface Drag {
  base: SharedValue<{ x: number; y: number }>
  lastDirection: SharedValue<Direction | null>
}

function useDrag(): Drag {
  const base = useSharedValue({ x: 0, y: 0 })
  const lastDirection = useSharedValue<Direction | null>(null)
  return useMemo(() => ({ base, lastDirection }), [base, lastDirection])
}

// An independent single-finger Pan gesture per person, each on its OWN View (sized/positioned to its own
// zone - zoneFor: a half each, or a quarter for four) rather than one shared View split via
// `hitSlop`. Direct port of Trap's TouchInputLayer.tsx's own reasoning: two touches landing in
// the same native touch-event batch (a genuine simultaneous two-player swipe) can race on which
// single shared recognizer claims which pointer and lose one or both turns; separate native
// views/recognizers have nothing left to race, since each only ever sees the pointer that landed on
// it. The board underneath still stays one undivided render - only touch handling is zoned.
function TouchInputLayer({ humanPlayers, enabled, onTurn, onActivate, controlInverted, currentDirections, out }: TouchInputLayerProps) {
  const solo = humanPlayers.length === 1
  const { orientationMode, p1OnRight } = useSeatSplit()

  const playTurn = useGameSound(SNAKE_SOUNDS.turn)
  const { selection } = useVibration()

  // Everything handleTurn/handleActivate need, kept in a ref rather than closed over directly, so
  // those two callbacks - and therefore makeSnakeGesture and the Gesture objects it builds below -
  // can stay referentially stable across renders, exactly mirroring Trap's identical
  // TouchInputLayer.tsx latestRef: RNGH tears down and re-attaches its native recognizer on every
  // new gesture object handed to GestureDetector, and a touch that starts mid-rebuild loses its
  // recognizer state entirely. currentDirections in particular is a fresh object every single game
  // tick (see PlayScreen.tsx), so closing over it directly meant rebuilding every Gesture.Pan()/
  // Gesture.Tap() several times a second during play.
  const latestRef = useRef({ onTurn, onActivate, controlInverted, currentDirections, out, playTurn, selection })
  useEffect(() => {
    latestRef.current = { onTurn, onActivate, controlInverted, currentDirections, out, playTurn, selection }
  })

  // Web: turns off the browser's own touch gestures (pinch-zoom, pan, pull-to-refresh, overscroll
  // swipe-to-navigate) for as long as the board is up. Without this, two players touching a
  // touchscreen laptop at once (a Surface, in 2 Player) read as a pinch: the page zoomed in, the
  // board's bottom edge and its wall slid off screen, and a snake crashed into a wall nobody could
  // see. The same body styles as Trap's TouchInputLayer.web.tsx, but held for the whole
  // screen, not only while turns are live, so a pinch during the countdown or on the result cards
  // can't zoom either.
  useEffect(() => {
    if (Platform.OS !== 'web') return
    const { style } = document.body
    const previousTouchAction = style.touchAction
    const previousOverscrollBehavior = style.overscrollBehavior
    style.touchAction = 'none'
    style.overscrollBehavior = 'none'
    return () => {
      style.touchAction = previousTouchAction
      style.overscrollBehavior = previousOverscrollBehavior
    }
  }, [])

  const handleTurn = useCallback((snakeId: SnakeId, direction: Direction) => {
    const { onTurn, controlInverted, currentDirections, out, playTurn, selection } = latestRef.current
    if (out?.[snakeId]) return
    const invertedDirection = applyControlInversion(direction, controlInverted[snakeId]!)
    onTurn(snakeId, invertedDirection)
    if (isEffectiveTurn(invertedDirection, currentDirections[snakeId]!)) {
      playTurn()
      selection()
    }
  }, [])

  const handleActivate = useCallback((snakeId: SnakeId) => {
    const { onActivate, out } = latestRef.current
    if (!out?.[snakeId]) onActivate(snakeId)
  }, [])

  // The gesture worklets call these through callWorkletCallback + a key, never scheduleOnRN(handleTurn) directly: react-native-worklets
  // holds a scheduleOnRN target from native code for as long as the worklet's cached copy lives, and a component callback there
  // would pin this component (and everything it closes over) in memory forever.
  const turnKey = useWorkletCallback(handleTurn)
  const activateKey = useWorkletCallback(handleActivate)

  const drag1 = useDrag()
  const drag2 = useDrag()
  const drag3 = useDrag()
  const drag4 = useDrag()

  // Resolves a turn continuously during the drag (onUpdate) instead of once at release, so a
  // player can chain several turns within one continuous touch without lifting their finger - see
  // Trap's TouchInputLayer.tsx's makePlayerGesture for the full rationale. Composed with a
  // Gesture.Tap for powerup activation (a stationary tap, not a drag) via Gesture.Simultaneous, so
  // both recognizers share the exact same zone rather than needing a separate hit-target.
  const makeSnakeGesture = useCallback(
    (snakeId: SnakeId, { base, lastDirection }: Drag) => {
      const pan = Gesture.Pan()
        .maxPointers(1)
        .minDistance(0)
        // Empty, but required: Gesture.Simultaneous(pan, tap) below silently never recognizes
        // either gesture (no onStart, no onUpdate, nothing) when neither has an explicit
        // hitSlop() call. A bare Pan alone (no Tap composed in) works fine without it; it's
        // specifically the Simultaneous+Tap combination that needs it. Reproduced against RNGH
        // 2.32.0. Both gestures need it, matching each other.
        .hitSlop({})
        .enabled(enabled)
        .onStart(() => {
          base.value = { x: 0, y: 0 }
          lastDirection.value = null
        })
        .onUpdate((e) => {
          const direction = resolveTurnIntent({
            translationX: e.translationX - base.value.x,
            translationY: e.translationY - base.value.y
          })
          if (!direction) return
          base.value = { x: e.translationX, y: e.translationY }
          if (direction !== lastDirection.value) {
            lastDirection.value = direction
            scheduleOnRN(callWorkletCallback, turnKey, snakeId, direction)
          }
        })

      // A dedicated, purpose-built recognizer for "was this a tap": TAP_MAX_DISTANCE, kept below
      // MIN_SWIPE_DISTANCE, is what RNGH itself uses to decide the gesture failed once a finger
      // drifts too far, rather than this file re-deriving "no swipe direction was ever recognized"
      // from the Pan's own state (the previous approach, which occasionally left a genuine but slightly
      // wobbly tap unrecognized, since human touches are rarely perfectly stationary). Runs
      // simultaneously with the Pan (see the Gesture.Simultaneous below) on the same zoned view;
      // `success` is false if the gesture failed (drifted too far, or was cancelled), so only a
      // real, released tap fires activation.
      const tap = Gesture.Tap()
        .maxDistance(TAP_MAX_DISTANCE)
        .hitSlop({})
        .enabled(enabled)
        .onEnd((_event, success) => {
          if (success) scheduleOnRN(callWorkletCallback, activateKey, snakeId)
        })

      return Gesture.Simultaneous(pan, tap)
    },
    [enabled, turnKey, activateKey]
  )

  const gestures = useMemo(() => {
    const drags: Record<SnakeId, Drag> = { 1: drag1, 2: drag2, 3: drag3, 4: drag4 }
    return humanPlayers.map((snakeId) => makeSnakeGesture(snakeId, drags[snakeId]))
  }, [humanPlayers, makeSnakeGesture, drag1, drag2, drag3, drag4])

  // Face-to-face: top/bottom split (snake 1 = near/bottom zone, since snake 1 is assumed to be the
  // device's owner and the near zone faces them; snake 2 = far/top zone). Side-by-side (at a computer, or
  // a wide window): whichever seat is on the right gets the right zone. A party's quarters are the same
  // whatever the window's shape.
  return (
    <View style={StyleSheet.absoluteFill}>
      {humanPlayers.map((snakeId, i) => (
        <GestureDetector key={snakeId} gesture={gestures[i]}>
          {/* collapsable={false}: without a prop that makes it stand out, RN's view-flattening
          optimization merges this plain View into its parent, and GestureDetector's ref then attaches
          to nothing - the gesture silently never receives a single touch. */}
          <View collapsable={false} style={solo ? StyleSheet.absoluteFill : zoneStyles[zoneFor(snakeId, humanPlayers.length, orientationMode, p1OnRight)]} testID={`touch-${snakeId}`} />
        </GestureDetector>
      ))}
    </View>
  )
}

// Memoized, and the play screen keys currentDirections and controlInverted on the values in them,
// so a tick doesn't re-render it: each re-render made every GestureDetector send its live gestures'
// config to native again (see Trap's shared TouchInputLayer for what that costs on Android).
export default memo(TouchInputLayer)
