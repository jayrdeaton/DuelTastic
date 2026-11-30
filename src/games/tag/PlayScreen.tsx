import { useAutoPaperTheme } from '@rific/auto-paper'
import { useVibration } from '@rific/feedback-press'
import { safeBack } from '@tastic/shell'
import { useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'

import { GRID_CELL_PX, scaleMsForCellPx } from '@/shared/match/constants'
import { MatchOverlays } from '@/shared/match/MatchOverlays'
import { type MatchRoundProps, MatchScreen } from '@/shared/match/MatchScreen'
import { boardStructureColor } from '@/shared/match/structureColor'
import TouchInputLayer from '@/shared/match/TouchInputLayer'
import { type Direction, humanPlayersFor, type Player } from '@/shared/match/types'
import { useMatchControls, useMatchFlow } from '@/shared/match/useMatchFlow'
import { useGameSound } from '@/shared/useGameSound'

import { TAG_RESULT_HOLD_MS, TAG_SPEED_INTERVAL_MS } from './constants'
import { freezeLeft } from './engine'
import { DEFAULT_SETTINGS } from './settings'
import { tagStats } from './stats'
import TagBoardHost from './TagBoardHost'
import { TagHud } from './TagHud'
import type { TagOptions, TagSeat, TagSettings } from './types'
import { useTagState } from './useTagState'

// A Tag match inside the shared frame (MatchScreen): Tag's own state, board and badges, in the same
// match as every game (useMatchControls, useMatchFlow and MatchOverlays), steered with the same swipes
// and keys. The seats take turns starting as It, seat 2 first.
function TagRound({ width: widthAtMount, height: heightAtMount, liveWidth, liveHeight, safeAreaInsetsPx: safeAreaInsetsPxAtMount, settings, gameMode, colors, profileNames, orientationMode: orientationModeAtMount, p1OnRight: p1OnRightAtMount, roundHistory, onRoundOutcome }: MatchRoundProps<TagSettings>) {
  const [width] = useState(widthAtMount)
  const [height] = useState(heightAtMount)
  const [orientationMode] = useState(orientationModeAtMount)
  const [p1OnRight] = useState(p1OnRightAtMount)
  // Frozen with the grid: the cells under a cutout in Full Screen (all zero otherwise; MatchScreen).
  const [safeAreaInsetsPx] = useState(safeAreaInsetsPxAtMount)

  const controls = useMatchControls(roundHistory)
  const options = useMemo<TagOptions>(() => ({ rule: settings.rule, arena: settings.arena, roundSeconds: settings.roundSeconds, powerups: settings.powerups }), [settings.rule, settings.arena, settings.roundSeconds, settings.powerups])
  // The shared grid size, as in every game, and a pace scaled to it, so a rider crosses the screen as
  // fast at every grid size.
  const cellPx = GRID_CELL_PX[settings.gridSizeTier]
  const intervalMs = scaleMsForCellPx(TAG_SPEED_INTERVAL_MS[settings.speedTier], cellPx)
  const startingIt: TagSeat = roundHistory.length % 2 === 0 ? 2 : 1
  const { state, turn, activate, beginPlaying, rematch, timeLeftMs } = useTagState({ width, height, cellPx, intervalMs, safeAreaInsetsPx, layout: orientationMode, p1OnRight, options, startingIt, cpu: gameMode === 'vsCpu' ? settings.cpuDifficulty : null, paused: controls.paused })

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
  const itSeconds = (seat: TagSeat) => Math.round((state.itTicks[seat] * intervalMs) / 1000)
  const flow = useMatchFlow({ controls, phase: state.phase, outcome: state.outcome, humanPlayers, rematch, onRoundOutcome, resultDelayMs: () => TAG_RESULT_HOLD_MS })

  // A tag lands with a sound and a buzz, and so does a bump into the edge or a pillar, with the crash
  // sound (Turf's crash home's).
  const playTag = useGameSound(require('../../../assets/sounds/notification.wav'))
  const playBump = useGameSound(require('../../../assets/sounds/crash.wav'))
  const vibration = useVibration()
  const feedbackRef = useRef({ playTag, playBump, vibration })
  useEffect(() => {
    feedbackRef.current = { playTag, playBump, vibration }
  }, [playTag, playBump, vibration])
  useEffect(() => {
    const { tagged, dazed } = state.events
    if (tagged === null && dazed.length === 0) return
    if (tagged !== null) feedbackRef.current.playTag()
    if (dazed.length > 0) feedbackRef.current.playBump()
    feedbackRef.current.vibration.notification()
  }, [state.events])

  const { colors: themeColors } = useAutoPaperTheme()
  const structureColor = boardStructureColor(themeColors)
  const boardScale = Math.min(liveWidth / width, liveHeight / height)

  return (
    <>
      <View style={{ width, height, transform: [{ scale: boardScale }] }}>
        <TagBoardHost grid={state.grid} cellPx={cellPx} pillars={state.pillars} portals={state.portals} players={state.players} it={state.it} orientationMode={orientationMode} p1OnRight={p1OnRight} freezeLeft={freezeLeft(state)} colors={colors} phase={state.phase} tick={state.tick} intervalMs={intervalMs} structureColor={structureColor} pickups={state.pickups} pickupColor={themeColors.tertiary} />
        <TouchInputLayer orientationMode={orientationMode} p1OnRight={p1OnRight} humanPlayers={humanPlayers} enabled={state.phase === 'playing' && !controls.paused} onTurn={turn} onActivate={activate} controlInverted={tangled} currentDirections={currentDirections} keyScheme={settings.controlScheme} />
      </View>

      {state.phase !== 'onboarding' && <TagHud insets={safeAreaInsetsPx} it={state.it} itSeconds1={itSeconds(1)} itSeconds2={itSeconds(2)} rule={options.rule} secondsLeft={Math.ceil(timeLeftMs / 1000)} colors={colors} humanPlayers={humanPlayers} held1={state.players[1].held} held2={state.players[2].held} powerupsOn={options.powerups.length > 0} />}

      <MatchOverlays phase={state.phase} orientationMode={orientationMode} p1OnRight={p1OnRight} settingsOpen={controls.settingsOpen} onSettingsDismiss={controls.closeSettings} onSettingsOpen={controls.openSettings} confirmVisible={controls.confirmVisible} cancelBack={controls.cancelBack} humanPlayers={humanPlayers} colors={colors} profileNames={profileNames} roundHistory={roundHistory} onOnboardingComplete={beginPlaying} showResultDialog={flow.showResultDialog} matchOver={controls.matchOver} controlsVisible={flow.controlsVisible} outcome={state.outcome} gameMode={gameMode} rematchReady={flow.rematchReady} onRequestRematch={flow.handleRequestRematch} onQuit={flow.handleQuit} onExit={safeBack} onBackPress={controls.requestBack} backgroundPaused={controls.backgroundPaused} onResume={controls.resume} onConfirmQuit={controls.quit} />
    </>
  )
}

// Tag's play screen: the shared match frame (MatchScreen) around TagRound.
export default function PlayScreen() {
  const { recordRoundOutcome } = tagStats.useDuelStats()
  return <MatchScreen gameId='tag' defaults={DEFAULT_SETTINGS} Round={TagRound} recordRoundOutcome={recordRoundOutcome} />
}
