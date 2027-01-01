import { callWorkletCallback, useWorkletCallback } from '@rific/core'
import { useVibration } from '@rific/feedback-press'
import { applyControlInversion, isEffectiveTurn } from '@tastic/input'
import { memo, useCallback, useEffect, useMemo, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { SharedValue, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { zoneFor, zoneStyles } from '@/shared/match/playerZones'
import { resolveTurnIntent, TAP_MAX_DISTANCE } from '@/shared/match/turnIntent'
import { Direction, KeyScheme, OrientationMode, Places, Player, PlayerMap } from '@/shared/match/types'
import { useKeyControls } from '@/shared/match/useKeyControls'
import { useGameSound } from '@/shared/useGameSound'

export interface TouchInputLayerProps {
  orientationMode: OrientationMode
  // Only meaningful when orientationMode === 'sideBySide' - see GameBoard.tsx's identical prop.
  p1OnRight: boolean
  // The people: [1, 2] for pass-and-play (the usual two-zone split below), three or four in quarters, and [1]
  // against CPUs, where the one person gets the whole board as their input area - see the solo branch below.
  humanPlayers: readonly Player[]
  enabled: boolean
  onTurn: (player: Player, direction: Direction) => void
  // Fires the player's held powerup - see makePlayerGesture's own Gesture.Tap below, a dedicated
  // recognizer for "was this a tap" rather than one inferred from the Pan's own drag state.
  onActivate: (player: Player) => void
  // Whether Hack currently has this player's steering inverted - applied here, at the single
  // JS-thread chokepoint every recognized turn already flows through (handleTurn), not inside the
  // UI-thread gesture worklet itself.
  controlInverted: PlayerMap<boolean>
  // Whose keys are whose, for a Mac's keyboard or one attached to an iPad (useKeyControls).
  keyScheme: PlayerMap<KeyScheme>
  // Each player's current heading, straight from game state - used to gate turn feedback
  // (sound/haptic) on isEffectiveTurn, so continuing straight or reversing 180° (both of which
  // applyTurnIntent silently no-ops in gameEngine.ts) doesn't fire feedback for a turn that never
  // actually happens.
  currentDirections: PlayerMap<Direction>
  // A party round's seats that are out: their zones steer nothing, and make no sound or buzz, while the
  // rest play on.
  out?: Places
}

// One player's drag, read and written from the UI-thread gesture worklets below (never touched from JS)
// so a whole continuous touch can be tracked without bouncing through React state. `base` is the
// translation (relative to the gesture's own onStart) at which the *current* segment began;
// `lastDirection` is the most recent direction recognized within this touch.
interface Drag {
  base: SharedValue<{ x: number; y: number }>
  lastDirection: SharedValue<Direction | null>
}

function useDrag(): Drag {
  const base = useSharedValue({ x: 0, y: 0 })
  const lastDirection = useSharedValue<Direction | null>(null)
  return useMemo(() => ({ base, lastDirection }), [base, lastDirection])
}

// An independent single-finger Pan gesture per player, each on its OWN View (sized/positioned to its own
// zone - see zoneFor: a half each, or a quarter for four) rather than one shared View split via `hitSlop`. A
// single view hosting two hitSlop-zoned recognizers looks equivalent on paper (RNGH hit-tests each recognizer's own
// region against a touch's start coordinate either way), but only actually holds up when the two
// touches start at distinct moments - two fingers landing in the same native touch-event batch
// (a genuine simultaneous two-player swipe, not two swipes a few frames apart) raced on which
// recognizer claimed which pointer, and lost one or both turns entirely. Separate native
// views/recognizers have nothing left to race: each one only ever sees the pointer that landed on
// it. The canvas underneath still stays one undivided render - only touch handling is zoned.
function TouchInputLayer({ orientationMode, p1OnRight, humanPlayers, enabled, onTurn, onActivate, controlInverted, keyScheme, currentDirections, out }: TouchInputLayerProps) {
  const solo = humanPlayers.length === 1

  const playTurn = useGameSound(require('../../../assets/sounds/turn.wav'), { poolSize: 8 })
  const playActivate = useGameSound(require('../../../assets/sounds/select.wav'), { poolSize: 4 })
  const { selection } = useVibration()

  // Everything handleTurn/handleActivate need, kept in a ref rather than closed over directly, so
  // those two callbacks - and therefore makePlayerGesture and the Gesture objects it builds below
  // - can stay referentially stable across renders. currentDirections in particular is a fresh
  // object every single game tick (each game's round component), so closing over it directly meant rebuilding
  // every Gesture.Pan()/Gesture.Tap() several times a second during play: RNGH tears down and
  // re-attaches its native recognizer on every new gesture object handed to GestureDetector, and a
  // touch that starts (or is mid-drag) exactly while that re-attach is happening loses its
  // recognizer state - no onStart, no onUpdate, nothing, for either finger. Reproduced directly:
  // logging inside onStart showed it firing reliably for isolated single swipes but silently
  // skipping on others with no code change in between, and dropping out almost every time under a
  // genuine two-finger simultaneous swipe (twice the exposure to the same race). None of this ref
  // plumbing is itself observable - it only exists to keep the gesture objects from being rebuilt
  // on a timer that has nothing to do with the player's actual touch.
  const latestRef = useRef({ onTurn, onActivate, controlInverted, currentDirections, out, playTurn, playActivate, selection })
  useEffect(() => {
    latestRef.current = { onTurn, onActivate, controlInverted, currentDirections, out, playTurn, playActivate, selection }
  })

  const handleTurn = useCallback((player: Player, direction: Direction) => {
    const { onTurn, controlInverted, currentDirections, out, playTurn, selection } = latestRef.current
    if (out?.[player]) return
    const invertedDirection = applyControlInversion(direction, controlInverted[player]!)
    onTurn(player, invertedDirection)
    if (isEffectiveTurn(invertedDirection, currentDirections[player]!)) {
      playTurn()
      selection()
    }
  }, [])

  const handleActivate = useCallback((player: Player) => {
    const { onActivate, out, playActivate, selection } = latestRef.current
    if (out?.[player]) return
    onActivate(player)
    playActivate()
    selection()
  }, [])

  useKeyControls({ enabled, humanPlayers, keyScheme, onTurn: handleTurn, onActivate: handleActivate })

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
  // player can chain several turns within one continuous touch without lifting their finger.
  // `base` tracks where the current segment started (in the gesture's own translation frame);
  // once a segment's delta crosses MIN_SWIPE_DISTANCE in some direction, `base` snaps to the
  // current point so the *next* segment is measured fresh, keeping detection responsive even
  // after a long drag. Firing onTurn is gated on the direction actually changing from the last
  // one recognized in this touch, so holding a straight line doesn't repeat the same dispatch
  // every MIN_SWIPE_DISTANCE px. That alone doesn't stop feedback for a swipe along the player's
  // current heading or its exact reverse - direction here still differs from lastDirection.value
  // (null) the first time either is swiped in a touch - so handleTurn separately gates its own
  // sound/haptic on isEffectiveTurn against the player's actual current heading.
  const makePlayerGesture = useCallback(
    (player: Player, { base, lastDirection }: Drag) => {
      const pan = Gesture.Pan()
        .maxPointers(1)
        .minDistance(0)
        // Empty, but required: Gesture.Simultaneous(pan, tap) below silently never recognizes
        // either gesture - no onStart, no onUpdate, nothing - when neither has an explicit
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
            player,
            translationX: e.translationX - base.value.x,
            translationY: e.translationY - base.value.y,
            orientationMode
          })
          if (!direction) return
          base.value = { x: e.translationX, y: e.translationY }
          if (direction !== lastDirection.value) {
            lastDirection.value = direction
            scheduleOnRN(callWorkletCallback, turnKey, player, direction)
          }
        })

      // A dedicated, purpose-built recognizer for "was this a tap" - TAP_MAX_DISTANCE, kept below
      // MIN_SWIPE_DISTANCE, is what RNGH itself uses to decide the gesture failed once a finger
      // drifts too far, rather than this file re-deriving "no swipe direction was ever recognized"
      // from the Pan's own state (the previous approach - occasionally left a genuine but slightly
      // wobbly tap unrecognized, since human touches are rarely perfectly stationary). Runs
      // simultaneously with the Pan (see the Gesture.Simultaneous below) on the same zoned view;
      // `success` is false if the gesture failed (drifted too far, or was cancelled), so only a
      // real, released tap fires activation.
      const tap = Gesture.Tap()
        .maxDistance(TAP_MAX_DISTANCE)
        .hitSlop({})
        .enabled(enabled)
        .onEnd((_event, success) => {
          if (success) scheduleOnRN(callWorkletCallback, activateKey, player)
        })

      return Gesture.Simultaneous(pan, tap)
    },
    [enabled, orientationMode, turnKey, activateKey]
  )

  const gestures = useMemo(() => {
    const drags: Record<Player, Drag> = { 1: drag1, 2: drag2, 3: drag3, 4: drag4 }
    return humanPlayers.map((player) => makePlayerGesture(player, drags[player]))
  }, [humanPlayers, makePlayerGesture, drag1, drag2, drag3, drag4])

  return (
    <View style={StyleSheet.absoluteFill}>
      {humanPlayers.map((player, i) => (
        <GestureDetector key={player} gesture={gestures[i]}>
          {/* collapsable={false}: without a prop that makes it stand out, RN's view-flattening
          optimization merges this plain View into its parent, and GestureDetector's ref then attaches
          to nothing - the gesture silently never receives a single touch. */}
          <View collapsable={false} style={solo ? StyleSheet.absoluteFill : zoneStyles[zoneFor(player, humanPlayers.length, orientationMode, p1OnRight)]} />
        </GestureDetector>
      ))}
    </View>
  )
}

// Memoized, and each round screen keys currentDirections and controlInverted on the values in them,
// so a tick re-renders the round screen but not this. Every re-render here re-renders each
// GestureDetector, whose props-keyed effect sends the live Pan's and Tap's config to native again
// (setGestureHandlerConfig and configureRelations for each, which on Android resets the handler's
// config before setting it), so a re-render every tick cost the JS thread that work 15 to 30 times
// a second during play, all of it to keep the same gestures.
export default memo(TouchInputLayer)
