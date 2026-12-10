import { useAutoPaperTheme } from '@rific/auto-paper'
import { useVibration } from '@rific/feedback-press'
import { safeBack } from '@tastic/shell'
import { useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'

import { boardStyle } from '@/shared/match/boardFit'
import { deathAnimationDurationMs, GRID_CELL_PX, scaleMsForCellPx } from '@/shared/match/constants'
import { MatchOverlays } from '@/shared/match/MatchOverlays'
import { type MatchRoundProps, MatchScreen } from '@/shared/match/MatchScreen'
import { ordinal } from '@/shared/match/places'
import { clockText, headAt, Readouts } from '@/shared/match/Readout'
import { boardStructureColor } from '@/shared/match/structureColor'
import TouchInputLayer from '@/shared/match/TouchInputLayer'
import type { Direction, Player, PlayerMap } from '@/shared/match/types'
import { useMatchControls, useMatchFlow } from '@/shared/match/useMatchFlow'
import { useGameSound } from '@/shared/useGameSound'

import { TURF_POWERUP_ICONS, TURF_RESULT_HOLD_MS, TURF_SPEED_INTERVAL_MS } from './constants'
import { turfPlaces } from './engine'
import { DEFAULT_SETTINGS } from './settings'
import { turfStats } from './stats'
import TurfBoardHost from './TurfBoardHost'
import type { TurfOptions, TurfSettings } from './types'
import { useTurfState } from './useTurfState'

// A Turf match inside the shared frame (MatchScreen): Turf's own state, board and readouts, in the
// same match as every game (useMatchControls, useMatchFlow and MatchOverlays: the countdown, the round
// cards, Play Again, Quit Match?, the Paused dialog and Settings), steered with the same swipes and
// keys.
function TurfRound({ width: widthAtMount, height: heightAtMount, liveWidth, liveHeight, fills, safeAreaInsetsPx: safeAreaInsetsPxAtMount, settings, gameMode, seats, cpuSeats, humanPlayers, colors, pickupColor, profileNames, orientationMode: orientationModeAtMount, p1OnRight: p1OnRightAtMount, roundHistory, onRoundOutcome, onBegin }: MatchRoundProps<TurfSettings>) {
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
  const { state, turn, activate, beginPlaying, rematch, timeLeftMs } = useTurfState({ seats, width, height, cellPx, intervalMs, safeAreaInsetsPx, layout: orientationMode, p1OnRight, options, cpuSeats, cpuDifficulty: settings.cpuDifficulty, paused: controls.paused })

  // Keyed on the values in them, not on state.players (a new object every tick), so the memoized
  // TouchInputLayer only re-renders when one of them changes (see its own comment). tangled too.
  const { 1: rider1, 2: rider2, 3: rider3, 4: rider4 } = state.players
  const direction1 = rider1.direction
  const direction2 = rider2.direction
  const direction3 = rider3?.direction
  const direction4 = rider4?.direction
  const currentDirections = useMemo<PlayerMap<Direction>>(() => ({ 1: direction1, 2: direction2, ...(direction3 && { 3: direction3 }), ...(direction4 && { 4: direction4 }) }), [direction1, direction2, direction3, direction4])
  // Tangle reverses a person's swipes and keys in the input layer, as Hack does in Trap.
  const tangled1 = rider1.effects.reverse !== null
  const tangled2 = rider2.effects.reverse !== null
  const tangled3 = rider3 && rider3.effects.reverse !== null
  const tangled4 = rider4 && rider4.effects.reverse !== null
  const tangled = useMemo<PlayerMap<boolean>>(() => ({ 1: tangled1, 2: tangled2, ...(tangled3 !== undefined && { 3: tangled3 }), ...(tangled4 !== undefined && { 4: tangled4 }) }), [tangled1, tangled2, tangled3, tangled4])
  // A crash plays out on the board as in Trap (TurfBoard's RiderCrash) and the result card waits
  // for the slower of the ones that ended the round; a round that ends on the clock holds on the final
  // board for a beat instead.
  const resultDelayMs = () => {
    const last = seats
      .filter((seat) => !state.out[seat])
      .map((seat) => state.players[seat]!)
      .filter(({ alive }) => !alive)
    if (last.length === 0) return TURF_RESULT_HOLD_MS
    return Math.max(...last.map(({ trail, leftFrom }) => deathAnimationDurationMs(trail.length + (leftFrom ? 1 : 0)).totalMs))
  }
  const flow = useMatchFlow({ controls, phase: state.phase, outcome: state.outcome, humanPlayers, out: state.out, rematch, onRoundOutcome, onBegin, resultDelayMs })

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
  const powerupsOn = options.powerups.length > 0
  // A party's readouts read each player's place; a round for two's the other's share.
  const places = gameMode === 'party' && turfPlaces(state)
  const { colors: themeColors } = useAutoPaperTheme()
  const fit = { size: { width, height }, room: { width: liveWidth, height: liveHeight }, grid: state.grid, cellPx, fills }
  const secondsLeft = Math.ceil(timeLeftMs / 1000)
  // Each player's share of the board, then in a round for two the other's, or in a party their place; and the clock.
  const content = (seat: Player, scored: boolean) => {
    if (!scored) return {}
    const share = { score: percent(state.ground[seat]!, totalCells), clock: clockText(secondsLeft) }
    if (places) return { ...share, place: ordinal(places[seat]!) }
    const them: Player = seat === 1 ? 2 : 1
    return { ...share, otherColor: colors[them]!, otherScore: percent(state.ground[them]!, totalCells) }
  }

  return (
    <>
      <View style={boardStyle(fit)}>
        <TurfBoardHost grid={state.grid} cellPx={cellPx} owner={state.owner} obstacles={state.obstacles} portals={state.portals} seats={seats} players={state.players} colors={colors} orientationMode={orientationMode} p1OnRight={p1OnRight} phase={state.phase} tick={state.tick} intervalMs={intervalMs} structureColor={boardStructureColor(themeColors)} pickups={state.pickups} pickupColor={pickupColor} edgeHidden={flow.edgeHidden} />
        <TouchInputLayer orientationMode={orientationMode} p1OnRight={p1OnRight} humanPlayers={humanPlayers} enabled={state.phase === 'playing' && !controls.paused} onTurn={turn} onActivate={activate} controlInverted={tangled} currentDirections={currentDirections} keyScheme={settings.controlScheme} out={state.out} />
      </View>

      <Readouts
        shown={state.phase !== 'onboarding'}
        fit={fit}
        heads={seats.filter((seat) => state.out[seat] === undefined).map((seat) => headAt(state.players[seat]!.head, cellPx))}
        seats={seats}
        party={gameMode === 'party'}
        humanPlayers={humanPlayers}
        orientationMode={orientationMode}
        p1OnRight={p1OnRight}
        insets={safeAreaInsetsPx}
        colors={colors}
        out={state.out}
        powerupsOn={powerupsOn}
        heldIcon={(seat) => {
          const held = state.players[seat]!.held
          return held && TURF_POWERUP_ICONS[held]
        }}
        content={content}
      />

      <MatchOverlays phase={state.phase} orientationMode={orientationMode} p1OnRight={p1OnRight} settingsOpen={controls.settingsOpen} onSettingsDismiss={controls.closeSettings} onSettingsOpen={controls.openSettings} confirmVisible={controls.confirmVisible} cancelBack={controls.cancelBack} guideCovering={controls.guideCovering} seats={seats} cpuSeats={cpuSeats} humanPlayers={humanPlayers} colors={colors} profileNames={profileNames} roundHistory={roundHistory} onOnboardingComplete={beginPlaying} showResultDialog={flow.showResultDialog} matchOver={controls.matchOver} controlsVisible={flow.controlsVisible} outcome={state.outcome} gameMode={gameMode} out={state.out} rematchReady={flow.rematchReady} onRequestRematch={flow.handleRequestRematch} onQuit={flow.handleQuit} onExit={safeBack} onBackPress={controls.requestBack} backgroundPaused={controls.backgroundPaused} onResume={controls.resume} onConfirmQuit={controls.quit} />
    </>
  )
}

// Turf's play screen: the shared match frame (MatchScreen) around TurfRound.
export default function PlayScreen() {
  const { recordRoundOutcome } = turfStats.useDuelStats()
  return <MatchScreen gameId='turf' defaults={DEFAULT_SETTINGS} Round={TurfRound} recordRoundOutcome={recordRoundOutcome} />
}

// A share of the board. Under 1% reads "<1%", not "0%", which would look like nothing left.
export function percent(cells: number, total: number): string {
  const share = (cells / total) * 100
  return cells > 0 && share < 0.5 ? '<1%' : `${Math.round(share)}%`
}
