import { useVibration } from '@rific/feedback-press'
import { applyControlInversion, isEffectiveTurn } from '@tastic/input'
import { hasKeyEvents } from '@tastic/input/keys'
import { memo } from 'react'

import { SNAKE_SOUNDS } from '@/games/snake/constants/sounds'
import { ControlScheme, Direction, Places, PlayerMap, SnakeId } from '@/games/snake/types'
import { useKeyControls } from '@/shared/match/useKeyControls'
import { useGameSound } from '@/shared/useGameSound'

export interface KeyboardInputLayerProps {
  enabled: boolean
  humanPlayers: readonly SnakeId[]
  controlScheme: PlayerMap<ControlScheme>
  onTurn: (snakeId: SnakeId, direction: Direction) => void
  // Always safe to wire regardless of whether powerups are even enabled this round - activate()
  // itself no-ops when the snake holds nothing (see snakeEngine.ts's applySnakePowerupActivation).
  onActivate: (snakeId: SnakeId) => void
  // Whether each seat's own controls are currently Mesmerized (see types/index.ts's
  // SnakeControlEffect) - a mesmerized seat's resolved key direction is inverted before onTurn ever
  // sees it, mirroring TouchInputLayer.tsx's identical prop.
  controlInverted: PlayerMap<boolean>
  // Each snake's current (committed) heading, straight from game state - used to gate the turn
  // sound/haptic on isEffectiveTurn, so continuing straight or reversing 180° (both of which
  // applySnakeTurnIntent silently no-ops in snakeEngine.ts) doesn't fire feedback for a turn that
  // never actually happens. Mirrors Trap's TouchInputLayer's identical prop.
  currentDirections: PlayerMap<Direction>
  // A party's snakes that are out: their keys steer nothing, and make no sound or buzz, while the rest
  // play on.
  out?: Places
}

// The keyboard, on the web and in the iOS app (useKeyControls), on top of TouchInputLayer's own always-on
// swipe zones: a seat's scheme only ever picks which keys steer it, never whether swiping works too. The other
// games' TouchInputLayer does both jobs. Snake's keys were a component of their own from the start.
function KeyboardInputLayer({ enabled, humanPlayers, controlScheme, onTurn, onActivate, controlInverted, currentDirections, out }: KeyboardInputLayerProps) {
  // Where no key can arrive (Android) this layer makes no player for a sound it never plays.
  const playTurn = useGameSound(SNAKE_SOUNDS.turn, { enabled: hasKeyEvents() })
  const { selection } = useVibration()

  useKeyControls({
    enabled,
    humanPlayers,
    keyScheme: controlScheme,
    onTurn: (snakeId, direction) => {
      if (out?.[snakeId]) return
      const invertedDirection = applyControlInversion(direction, controlInverted[snakeId]!)
      onTurn(snakeId, invertedDirection)
      if (isEffectiveTurn(invertedDirection, currentDirections[snakeId]!)) {
        playTurn()
        selection()
      }
    },
    onActivate: (snakeId) => {
      if (!out?.[snakeId]) onActivate(snakeId)
    }
  })

  return null
}

// Memoized like Snake's TouchInputLayer, so a tick doesn't render it.
export default memo(KeyboardInputLayer)
