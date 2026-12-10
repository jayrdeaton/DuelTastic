import { useAutoPaperTheme } from '@rific/auto-paper'
import { safeBack } from '@tastic/shell'
import { useMemo, useState } from 'react'
import { View } from 'react-native'

import GameBoardHost from '@/games/trap/components/GameBoardHost'
import { POWERUP_ICONS, TRAIL_SPEED_RATE } from '@/games/trap/constants/game'
import { useGameState } from '@/games/trap/hooks/useGameState'
import { DEFAULT_SETTINGS } from '@/games/trap/redux/settingsSlice'
import { trapStats } from '@/games/trap/stats'
import type { Direction, Player, PlayerMap, RoundSettings, Settings } from '@/games/trap/types'
import { seatsIn } from '@/games/trap/utils/gameEngine'
import { boardStyle } from '@/shared/match/boardFit'
import { deathAnimationDurationMs } from '@/shared/match/constants'
import { MatchOverlays } from '@/shared/match/MatchOverlays'
import { type MatchRoundProps, MatchScreen } from '@/shared/match/MatchScreen'
import { headAt, Readouts } from '@/shared/match/Readout'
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

  const { colors: themeColors } = useAutoPaperTheme()
  const fit = { size: { width, height }, room: { width: liveWidth, height: liveHeight }, grid: state.grid, cellPx, fills }
  // Each player's rounds won this match, then in a round for two the other side's.
  const wins = (seat: Player) => String(roundHistory.filter((outcome) => outcome.type === 'win' && outcome.winner === seat).length)
  const content = (seat: Player, scored: boolean) => {
    if (!scored) return {}
    if (party) return { score: wins(seat) }
    const them: Player = seat === 1 ? 2 : 1
    return { score: wins(seat), otherColor: colors[them]!, otherScore: wins(them) }
  }
  const obstacleColor = boardStructureColor(themeColors)

  return (
    <>
      {/* The design-resolution board and its touch zones, scaled as one to the live room (boardStyle), and
      centered in boardArea (MatchScreen) by the transform's own center. */}
      <View style={boardStyle(fit)}>
        <GameBoardHost seats={seats} players={state.players} tickIntervalMs={tickIntervalMs} cellPx={cellPx} grid={state.grid} orientationMode={orientationMode} p1OnRight={p1OnRight} tick={state.tick} pickups={state.pickups} pickupColor={pickupColor} obstacles={state.obstacles} obstacleColor={obstacleColor} portals={state.portals} overpass={state.overpass} deckColor={themeColors.background} trailSpeedRate={TRAIL_SPEED_RATE[settings.trailSpeedTier]} wrapEdges={settings.wrapEdges} edgeHidden={flow.edgeHidden} />
        <TouchInputLayer orientationMode={orientationMode} p1OnRight={p1OnRight} humanPlayers={humanPlayers} enabled={state.phase === 'playing' && !controls.paused} onTurn={turn} onActivate={activate} controlInverted={controlInverted} currentDirections={currentDirections} keyScheme={settings.controlScheme} out={state.out} />
      </View>

      {/* Outside the scaled View above: a readout is the same size however the board is scaled. */}
      <Readouts
        shown={state.phase !== 'onboarding'}
        fit={fit}
        heads={seatsIn(state).map((seat) => headAt(state.players[seat]!.trail.at(-1)!, cellPx))}
        seats={seats}
        party={party}
        humanPlayers={humanPlayers}
        orientationMode={orientationMode}
        p1OnRight={p1OnRight}
        insets={safeAreaInsetsPx}
        colors={colors}
        out={state.out}
        powerupsOn={settings.enabledPowerups.length > 0}
        heldIcon={(seat) => {
          const held = state.players[seat]!.heldPowerup
          return held && POWERUP_ICONS[held]
        }}
        content={content}
      />

      {/* Every floating dialog, and the back and settings chips, live in MatchOverlays, the board's
      sibling, so their live rotation tracking can never re-render the board/touch subtree above (see
      that component's own doc). Also outside the scaled View, same reason as the readouts: a dialog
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
