import { useAutoPaperTheme } from '@rific/auto-paper'
import { safeBack } from '@tastic/shell'
import { useMemo, useState } from 'react'
import { View } from 'react-native'

import GameBoardHost from '@/games/trap/components/GameBoardHost'
import { PartyPowerupHud, PowerupHud } from '@/games/trap/components/PowerupHud'
import { TRAIL_SPEED_RATE } from '@/games/trap/constants/game'
import { useGameState } from '@/games/trap/hooks/useGameState'
import { DEFAULT_SETTINGS } from '@/games/trap/redux/settingsSlice'
import { trapStats } from '@/games/trap/stats'
import type { Direction, PlayerMap, PowerupType, RoundSettings, Settings } from '@/games/trap/types'
import { seatsIn } from '@/games/trap/utils/gameEngine'
import { boardStyle } from '@/shared/match/boardFit'
import { deathAnimationDurationMs } from '@/shared/match/constants'
import { MatchOverlays } from '@/shared/match/MatchOverlays'
import { type MatchRoundProps, MatchScreen } from '@/shared/match/MatchScreen'
import { boardStructureColor } from '@/shared/match/structureColor'
import TouchInputLayer from '@/shared/match/TouchInputLayer'
import { useMatchControls, useMatchFlow } from '@/shared/match/useMatchFlow'

// A Trap match inside the shared frame (MatchScreen), which mounts it only once the board area
// has been measured, so useGameState's lazy initial state (see useGameState.ts) is always built from
// a real board size. Mounted exactly once for the life of a match - width/height/orientationMode/
// p1OnRight below are all frozen at that single mount via lazy useState, so a later rotation never
// tears the round down, rebuilds the grid, or touches the board/touch layer at all.
function GameRound({ width: widthAtMount, height: heightAtMount, liveWidth, liveHeight, fills, safeAreaInsetsPx: safeAreaInsetsPxAtMount, settings: matchSettings, gameMode, seats, cpuSeats, humanPlayers, colors, pickupColor, profileNames, orientationMode: orientationModeAtMount, p1OnRight: p1OnRightAtMount, roundHistory, onRoundOutcome, onBegin }: MatchRoundProps<Settings>) {
  const [settings] = useState<RoundSettings>(() => ({ ...matchSettings, gameMode }))
  const [width] = useState(widthAtMount)
  const [height] = useState(heightAtMount)
  const [safeAreaInsetsPx] = useState(safeAreaInsetsPxAtMount)
  const [orientationMode] = useState(orientationModeAtMount)
  const [p1OnRight] = useState(p1OnRightAtMount)
  // The match's dialogs and pause (see useMatchFlow.ts), ahead of useGameState, which needs `paused`.
  const controls = useMatchControls(roundHistory)
  const { state, turn, activate, beginPlaying, rematch, tickIntervalMs, cellPx } = useGameState(width, height, settings, colors, orientationMode, p1OnRight, safeAreaInsetsPx, controls.paused, seats, cpuSeats)

  const party = gameMode === 'party'
  // Seats 3 and 4 are only there in a party with that many (PlayerMap).
  const { 1: rider1, 2: rider2, 3: rider3, 4: rider4 } = state.players
  // Both keyed on the values in them, not on state.players (a new object every tick), so the
  // memoized TouchInputLayer only re-renders when one of them changes (see its own comment).
  const inverted1 = rider1.effects.control !== null
  const inverted2 = rider2.effects.control !== null
  const inverted3 = rider3 && rider3.effects.control !== null
  const inverted4 = rider4 && rider4.effects.control !== null
  const controlInverted = useMemo<PlayerMap<boolean>>(() => ({ 1: inverted1, 2: inverted2, 3: inverted3, 4: inverted4 }), [inverted1, inverted2, inverted3, inverted4])
  // Fed to TouchInputLayer so it can gate turn feedback (sound/haptic) on a swipe that would
  // actually turn the player - see isEffectiveTurn.
  const direction1 = rider1.direction
  const direction2 = rider2.direction
  const direction3 = rider3?.direction
  const direction4 = rider4?.direction
  const currentDirections = useMemo<PlayerMap<Direction>>(() => ({ 1: direction1, 2: direction2, 3: direction3, 4: direction4 }), [direction1, direction2, direction3, direction4])

  // The same for PowerupHud, which a round for two has (a party's badges are each handed their own).
  const held1 = rider1.heldPowerup
  const held2 = rider2.heldPowerup
  const held = useMemo<Record<1 | 2, PowerupType | null>>(() => ({ 1: held1, 2: held2 }), [held1, held2])

  // The board reacts to the round's end at once - each crashed player's own Rider (see
  // GameBoard.tsx) starts its explosion-then-wipe death sequence the instant its `alive` flips false -
  // and the result card waits for the slowest of those that crashed as the round ended (everyone left, on
  // a draw, or the last person with CPUs riding on), so it never covers a still-wiping trail. A party's earlier ones are in state.out and have
  // had theirs. Read once, when the round ends: a dead player's trail never changes again
  // that round, and RiderCrash.tsx computes the same number from deathAnimationDurationMs.
  const resultDelayMs = () => {
    const crashed = seats.filter((seat) => !state.players[seat]!.alive && state.out[seat] === undefined)
    return Math.max(0, ...crashed.map((seat) => deathAnimationDurationMs(state.players[seat]!.trail.length).totalMs))
  }
  const flow = useMatchFlow({ controls, phase: state.phase, outcome: state.outcome, humanPlayers, out: state.out, rematch, onRoundOutcome, onBegin, resultDelayMs })

  const showHeld = state.phase === 'playing' && settings.enabledPowerups.length > 0
  const { colors: themeColors } = useAutoPaperTheme()
  const obstacleColor = boardStructureColor(themeColors)

  return (
    <>
      {/* The design-resolution board and its touch zones, scaled as one to the live room (boardStyle), and
      centered in boardArea (MatchScreen) by the transform's own center. */}
      <View style={boardStyle({ size: { width, height }, room: { width: liveWidth, height: liveHeight }, grid: state.grid, cellPx, fills })}>
        <GameBoardHost seats={seats} players={state.players} phase={state.phase} tickIntervalMs={tickIntervalMs} cellPx={cellPx} grid={state.grid} orientationMode={orientationMode} p1OnRight={p1OnRight} tick={state.tick} pickups={state.pickups} pickupColor={pickupColor} obstacles={state.obstacles} obstacleColor={obstacleColor} portals={state.portals} overpass={state.overpass} deckColor={themeColors.background} trailSpeedRate={TRAIL_SPEED_RATE[settings.trailSpeedTier]} wrapEdges={settings.wrapEdges} />
        <TouchInputLayer orientationMode={orientationMode} p1OnRight={p1OnRight} humanPlayers={humanPlayers} enabled={state.phase === 'playing' && !controls.paused} onTurn={turn} onActivate={activate} controlInverted={controlInverted} currentDirections={currentDirections} keyScheme={settings.controlScheme} out={state.out} />
      </View>

      {/* Deliberately OUTSIDE the scaled View above, unlike GameBoardHost/TouchInputLayer - a held
      powerup's badge is UI chrome, not part of the rendered world, and needs to stay a legible,
      comfortably-tappable fixed size (see PowerupHud's own 12px corner insets) regardless of
      whatever size the board itself is currently scaled to. */}
      {showHeld && !party && <PowerupHud held={held} orientationMode={orientationMode} p1OnRight={p1OnRight} atComputer={flow.atComputer} insets={safeAreaInsetsPx} />}
      {showHeld && party && seatsIn(state).map((seat) => <PartyPowerupHud key={seat} seat={seat} seatCount={seats.length} humanPlayers={humanPlayers} held={state.players[seat]!.heldPowerup} insets={safeAreaInsetsPx} />)}

      {/* Every floating dialog, and the back and settings chips, live in MatchOverlays, the board's
      sibling, so their live rotation tracking can never re-render the board/touch subtree above (see
      that component's own doc). Also outside the scaled View, same reason as PowerupHud: a dialog
      shouldn't shrink just because the board did. */}
      <MatchOverlays phase={state.phase} orientationMode={orientationMode} p1OnRight={p1OnRight} settingsOpen={controls.settingsOpen} onSettingsDismiss={controls.closeSettings} onSettingsOpen={controls.openSettings} confirmVisible={controls.confirmVisible} cancelBack={controls.cancelBack} guideCovering={controls.guideCovering} seats={seats} cpuSeats={cpuSeats} humanPlayers={humanPlayers} colors={colors} profileNames={profileNames} roundHistory={roundHistory} onOnboardingComplete={beginPlaying} showResultDialog={flow.showResultDialog} matchOver={controls.matchOver} controlsVisible={flow.controlsVisible} outcome={state.outcome ?? null} gameMode={gameMode} out={state.out} rematchReady={flow.rematchReady} onRequestRematch={flow.handleRequestRematch} onQuit={flow.handleQuit} onExit={safeBack} onBackPress={controls.requestBack} backgroundPaused={controls.backgroundPaused} onResume={controls.resume} onConfirmQuit={controls.quit} />
    </>
  )
}

// Trap's play screen: the shared match frame (MatchScreen) around GameRound.
export default function PlayScreen() {
  const { recordRoundOutcome } = trapStats.useDuelStats()
  return <MatchScreen gameId='trap' defaults={DEFAULT_SETTINGS} Round={GameRound} recordRoundOutcome={recordRoundOutcome} />
}
