import { useAutoPaperTheme } from '@rific/auto-paper'
import { useVibration } from '@rific/feedback-press'
import { safeBack } from '@tastic/shell'
import { useEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'

import { boardStyle } from '@/shared/match/boardFit'
import { GRID_CELL_PX, scaleMsForCellPx } from '@/shared/match/constants'
import { MatchOverlays } from '@/shared/match/MatchOverlays'
import { type MatchRoundProps, MatchScreen } from '@/shared/match/MatchScreen'
import { clockText, headAt, Readouts } from '@/shared/match/Readout'
import { boardStructureColor } from '@/shared/match/structureColor'
import TouchInputLayer from '@/shared/match/TouchInputLayer'
import type { Player, PlayerMap } from '@/shared/match/types'
import { useMatchControls, useMatchFlow } from '@/shared/match/useMatchFlow'
import { useGameSound } from '@/shared/useGameSound'

import { TAG_POWERUP_ICONS, TAG_RESULT_HOLD_MS, TAG_SPEED_INTERVAL_MS } from './constants'
import { freezeLeft, ridersIn, startingItFor } from './engine'
import { DEFAULT_SETTINGS } from './settings'
import { tagStats } from './stats'
import TagBoardHost from './TagBoardHost'
import type { TagOptions, TagPlayer, TagSettings } from './types'
import { useTagState } from './useTagState'

// What each seat has, seats 3 and 4 only where there is one.
function playerMap<T>(first: T, second: T, third: T | undefined, fourth: T | undefined): PlayerMap<T> {
  return { 1: first, 2: second, ...(third !== undefined && { 3: third }), ...(fourth !== undefined && { 4: fourth }) }
}

const isTangled = (player: TagPlayer) => player.effects.reverse !== null

// A Tag match inside the shared frame (MatchScreen): Tag's own state, board and readouts, in the same
// match as every game (useMatchControls, useMatchFlow and MatchOverlays), steered with the same swipes
// and keys. The seats take turns starting as It, seat 2 first.
function TagRound({ width: widthAtMount, height: heightAtMount, liveWidth, liveHeight, fills, safeAreaInsetsPx: safeAreaInsetsPxAtMount, settings, gameMode, seats, cpuSeats, humanPlayers, colors, pickupColor, profileNames, orientationMode: orientationModeAtMount, p1OnRight: p1OnRightAtMount, roundHistory, onRoundOutcome, onBegin }: MatchRoundProps<TagSettings>) {
  const [width] = useState(widthAtMount)
  const [height] = useState(heightAtMount)
  const [orientationMode] = useState(orientationModeAtMount)
  const [p1OnRight] = useState(p1OnRightAtMount)
  // Frozen with the grid: the cells under a cutout in Full Screen (all zero otherwise; MatchScreen).
  const [safeAreaInsetsPx] = useState(safeAreaInsetsPxAtMount)

  const controls = useMatchControls(roundHistory)
  const party = gameMode === 'party'
  const options = useMemo<TagOptions>(() => ({ rule: settings.rule, arena: settings.arena, roundSeconds: settings.roundSeconds, powerups: settings.powerups }), [settings.rule, settings.arena, settings.roundSeconds, settings.powerups])
  // The shared grid size, as in every game, and a pace scaled to it, so a rider crosses the screen as
  // fast at every grid size.
  const cellPx = GRID_CELL_PX[settings.gridSizeTier]
  const intervalMs = scaleMsForCellPx(TAG_SPEED_INTERVAL_MS[settings.speedTier], cellPx)
  const { state, turn, activate, beginPlaying, rematch, timeLeftMs } = useTagState({ seats, width, height, cellPx, intervalMs, safeAreaInsetsPx, layout: orientationMode, p1OnRight, options, startingIt: startingItFor(seats, roundHistory.length), cpuSeats, cpuDifficulty: settings.cpuDifficulty, paused: controls.paused })

  // Keyed on the values in them, not on state.players (a new object every tick), so the memoized
  // TouchInputLayer only re-renders when one of them changes (see its own comment). tangled too.
  const { 1: p1, 2: p2, 3: p3, 4: p4 } = state.players
  const direction1 = p1.direction
  const direction2 = p2.direction
  const direction3 = p3?.direction
  const direction4 = p4?.direction
  const currentDirections = useMemo(() => playerMap(direction1, direction2, direction3, direction4), [direction1, direction2, direction3, direction4])
  // Tangle reverses a person's swipes and keys in the input layer, as Hack does in Trap.
  const tangled1 = isTangled(p1)
  const tangled2 = isTangled(p2)
  const tangled3 = p3 && isTangled(p3)
  const tangled4 = p4 && isTangled(p4)
  const tangled = useMemo(() => playerMap(tangled1, tangled2, tangled3, tangled4), [tangled1, tangled2, tangled3, tangled4])
  const itSeconds = (seat: Player) => Math.round((state.itTicks[seat]! * intervalMs) / 1000)
  const flow = useMatchFlow({ controls, phase: state.phase, outcome: state.outcome, humanPlayers, out: state.out, rematch, onRoundOutcome, onBegin, resultDelayMs: () => TAG_RESULT_HOLD_MS })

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
  const fit = { size: { width, height }, room: { width: liveWidth, height: liveHeight }, grid: state.grid, cellPx, fills }
  const secondsLeft = Math.ceil(timeLeftMs / 1000)
  // Whether each player is It or running and the clock; on Least Time It their time as It, and in a round for two
  // the other's.
  const content = (seat: Player, scored: boolean) => {
    if (!scored) return {}
    const isIt = state.it === seat
    const status = { status: isIt ? 'IT' : 'RUN', statusFilled: isIt, clock: clockText(secondsLeft) }
    if (options.rule !== 'leastIt') return status
    const own = { ...status, score: `${itSeconds(seat)}s` }
    if (party) return own
    const them: Player = seat === 1 ? 2 : 1
    return { ...own, otherColor: colors[them]!, otherScore: `${itSeconds(them)}s` }
  }

  return (
    <>
      <View style={boardStyle(fit)}>
        <TagBoardHost grid={state.grid} cellPx={cellPx} pillars={state.pillars} portals={state.portals} seats={seats} players={state.players} out={state.out} it={state.it} orientationMode={orientationMode} p1OnRight={p1OnRight} freezeLeft={freezeLeft(state)} colors={colors} phase={state.phase} tick={state.tick} intervalMs={intervalMs} structureColor={structureColor} pickups={state.pickups} pickupColor={pickupColor} edgeHidden={flow.edgeHidden} />
        <TouchInputLayer orientationMode={orientationMode} p1OnRight={p1OnRight} humanPlayers={humanPlayers} enabled={state.phase === 'playing' && !controls.paused} onTurn={turn} onActivate={activate} controlInverted={tangled} currentDirections={currentDirections} keyScheme={settings.controlScheme} out={state.out} />
      </View>

      <Readouts
        shown={state.phase !== 'onboarding'}
        fit={fit}
        heads={ridersIn(state).map((seat) => headAt(state.players[seat]!.head, cellPx))}
        seats={seats}
        party={party}
        humanPlayers={humanPlayers}
        orientationMode={orientationMode}
        p1OnRight={p1OnRight}
        insets={safeAreaInsetsPx}
        colors={colors}
        out={state.out}
        powerupsOn={options.powerups.length > 0}
        heldIcon={(seat) => {
          const held = state.players[seat]!.held
          return held && TAG_POWERUP_ICONS[held]
        }}
        content={content}
      />

      <MatchOverlays phase={state.phase} orientationMode={orientationMode} p1OnRight={p1OnRight} settingsOpen={controls.settingsOpen} onSettingsDismiss={controls.closeSettings} onSettingsOpen={controls.openSettings} confirmVisible={controls.confirmVisible} cancelBack={controls.cancelBack} guideCovering={controls.guideCovering} seats={seats} cpuSeats={cpuSeats} humanPlayers={humanPlayers} colors={colors} profileNames={profileNames} roundHistory={roundHistory} onOnboardingComplete={beginPlaying} showResultDialog={flow.showResultDialog} matchOver={controls.matchOver} controlsVisible={flow.controlsVisible} outcome={state.outcome} gameMode={gameMode} out={state.out} rematchReady={flow.rematchReady} onRequestRematch={flow.handleRequestRematch} onQuit={flow.handleQuit} onExit={safeBack} onBackPress={controls.requestBack} backgroundPaused={controls.backgroundPaused} onResume={controls.resume} onConfirmQuit={controls.quit} />
    </>
  )
}

// Tag's play screen: the shared match frame (MatchScreen) around TagRound.
export default function PlayScreen() {
  const { recordRoundOutcome } = tagStats.useDuelStats()
  return <MatchScreen gameId='tag' defaults={DEFAULT_SETTINGS} Round={TagRound} recordRoundOutcome={recordRoundOutcome} />
}
