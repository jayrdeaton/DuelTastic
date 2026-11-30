import { useAutoPaperTheme } from '@rific/auto-paper'
import { useVibration } from '@rific/feedback-press'
import { safeBack } from '@tastic/shell'
import { useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'

import { deathAnimationDurationMs, GRID_CELL_PX, scaleMsForCellPx } from '@/shared/match/constants'
import { MatchOverlays } from '@/shared/match/MatchOverlays'
import { type MatchRoundProps, MatchScreen } from '@/shared/match/MatchScreen'
import { boardStructureColor } from '@/shared/match/structureColor'
import TouchInputLayer from '@/shared/match/TouchInputLayer'
import { type Direction, humanPlayersFor, type Player } from '@/shared/match/types'
import { useMatchControls, useMatchFlow } from '@/shared/match/useMatchFlow'
import { useGameSound } from '@/shared/useGameSound'

import { TURF_RESULT_HOLD_MS, TURF_SPEED_INTERVAL_MS } from './constants'
import { DEFAULT_SETTINGS } from './settings'
import { turfStats } from './stats'
import TurfBoardHost from './TurfBoardHost'
import { TurfHud } from './TurfHud'
import type { TurfOptions, TurfSeat, TurfSettings } from './types'
import { useTurfState } from './useTurfState'

// A Turf match inside the shared frame (MatchScreen): Turf's own state, board and score badges, in the
// same match as every game (useMatchControls, useMatchFlow and MatchOverlays: the countdown, the round
// cards, Play Again, Quit Match?, the Paused dialog and Settings), steered with the same swipes and
// keys.
function TurfRound({ width: widthAtMount, height: heightAtMount, liveWidth, liveHeight, safeAreaInsetsPx: safeAreaInsetsPxAtMount, settings, gameMode, colors, profileNames, orientationMode: orientationModeAtMount, p1OnRight: p1OnRightAtMount, roundHistory, onRoundOutcome }: MatchRoundProps<TurfSettings>) {
  const [width] = useState(widthAtMount)
  const [height] = useState(heightAtMount)
  const [orientationMode] = useState(orientationModeAtMount)
  const [p1OnRight] = useState(p1OnRightAtMount)
  // Frozen with the grid: the cells under a cutout in Full Screen (all zero otherwise; MatchScreen).
  const [safeAreaInsetsPx] = useState(safeAreaInsetsPxAtMount)

  const controls = useMatchControls(roundHistory)
  const cellPx = GRID_CELL_PX[settings.gridSizeTier]
  const intervalMs = scaleMsForCellPx(TURF_SPEED_INTERVAL_MS[settings.speedTier], cellPx)
  const options = useMemo<TurfOptions>(() => ({ arena: settings.arena, crash: settings.crash, ownTrailDeadly: settings.ownTrailDeadly, powerups: settings.powerups, roundSeconds: settings.roundSeconds }), [settings.arena, settings.crash, settings.ownTrailDeadly, settings.powerups, settings.roundSeconds])
  const { state, turn, activate, beginPlaying, rematch, timeLeftMs } = useTurfState({ width, height, cellPx, intervalMs, safeAreaInsetsPx, layout: orientationMode, p1OnRight, options, cpu: gameMode === 'vsCpu' ? settings.cpuDifficulty : null, paused: controls.paused })

  const humanPlayers = useMemo(() => humanPlayersFor(gameMode), [gameMode])
  // Keyed on the values in them, not on state.players (a new object every tick), so the memoized
  // TouchInputLayer only re-renders when one of them changes (see its own comment). tangled too.
  const direction1 = state.players[1].direction
  const direction2 = state.players[2].direction
  const currentDirections = useMemo<Record<Player, Direction>>(() => ({ 1: direction1, 2: direction2 }), [direction1, direction2])
  // Tangle reverses a person's swipes and keys in the input layer, as Hack does in Trap.
  const tangled1 = state.players[1].effects.reverse !== null
  const tangled2 = state.players[2].effects.reverse !== null
  const tangled = useMemo<Record<Player, boolean>>(() => ({ 1: tangled1, 2: tangled2 }), [tangled1, tangled2])
  // A crash plays out on the board as in Trap (TurfBoard's RiderCrash) and the result card waits
  // for the slower one; a round that ends on the clock holds on the final board for a beat instead.
  const resultDelayMs = () => {
    const out = ([1, 2] as TurfSeat[]).filter((seat) => !state.players[seat].alive)
    if (out.length === 0) return TURF_RESULT_HOLD_MS
    return Math.max(...out.map((seat) => deathAnimationDurationMs(state.players[seat].trail.length + (state.players[seat].leftFrom ? 1 : 0)).totalMs))
  }
  const flow = useMatchFlow({ controls, phase: state.phase, outcome: state.outcome, humanPlayers, rematch, onRoundOutcome, resultDelayMs })

  // A crash that sends a rider home (Crash Sends Home) lands with the crash sound and a buzz, as a
  // crash that ends the round does (useMatchFlow).
  const playCrash = useGameSound(require('../../../assets/sounds/crash.wav'))
  const vibration = useVibration()
  const feedbackRef = useRef({ playCrash, vibration })
  useEffect(() => {
    feedbackRef.current = { playCrash, vibration }
  }, [playCrash, vibration])
  useEffect(() => {
    if (state.events.sentHome.length === 0) return
    feedbackRef.current.playCrash()
    feedbackRef.current.vibration.notification()
  }, [state.events])

  // The cells there are to own.
  const totalCells = useMemo(() => state.blocked.length - state.blocked.reduce((sum, value) => sum + value, 0), [state.blocked])
  const { colors: themeColors } = useAutoPaperTheme()
  const boardScale = Math.min(liveWidth / width, liveHeight / height)

  return (
    <>
      <View style={{ width, height, transform: [{ scale: boardScale }] }}>
        <TurfBoardHost grid={state.grid} cellPx={cellPx} owner={state.owner} obstacles={state.obstacles} portals={state.portals} players={state.players} colors={colors} orientationMode={orientationMode} p1OnRight={p1OnRight} phase={state.phase} tick={state.tick} intervalMs={intervalMs} structureColor={boardStructureColor(themeColors)} pickups={state.pickups} pickupColor={themeColors.tertiary} />
        <TouchInputLayer orientationMode={orientationMode} p1OnRight={p1OnRight} humanPlayers={humanPlayers} enabled={state.phase === 'playing' && !controls.paused} onTurn={turn} onActivate={activate} controlInverted={tangled} currentDirections={currentDirections} keyScheme={settings.controlScheme} />
      </View>

      {state.phase !== 'onboarding' && <TurfHud insets={safeAreaInsetsPx} ground1={state.ground[1]} ground2={state.ground[2]} totalCells={totalCells} secondsLeft={Math.ceil(timeLeftMs / 1000)} colors={colors} humanPlayers={humanPlayers} held1={state.players[1].held} held2={state.players[2].held} powerupsOn={options.powerups.length > 0} />}

      <MatchOverlays phase={state.phase} orientationMode={orientationMode} p1OnRight={p1OnRight} settingsOpen={controls.settingsOpen} onSettingsDismiss={controls.closeSettings} onSettingsOpen={controls.openSettings} confirmVisible={controls.confirmVisible} cancelBack={controls.cancelBack} humanPlayers={humanPlayers} colors={colors} profileNames={profileNames} roundHistory={roundHistory} onOnboardingComplete={beginPlaying} showResultDialog={flow.showResultDialog} matchOver={controls.matchOver} controlsVisible={flow.controlsVisible} outcome={state.outcome} gameMode={gameMode} rematchReady={flow.rematchReady} onRequestRematch={flow.handleRequestRematch} onQuit={flow.handleQuit} onExit={safeBack} onBackPress={controls.requestBack} backgroundPaused={controls.backgroundPaused} onResume={controls.resume} onConfirmQuit={controls.quit} />
    </>
  )
}

// Turf's play screen: the shared match frame (MatchScreen) around TurfRound.
export default function PlayScreen() {
  const { recordRoundOutcome } = turfStats.useDuelStats()
  return <MatchScreen gameId='turf' defaults={DEFAULT_SETTINGS} Round={TurfRound} recordRoundOutcome={recordRoundOutcome} />
}
