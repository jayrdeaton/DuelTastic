import { useKeepAwake } from '@rific/core'
import { useVibration } from '@rific/feedback-press'
import { useToast } from '@rific/toaster'
import { useBackgroundPause } from '@tastic/core'
import { useQuitConfirmation } from '@tastic/hud'
import { liveplayActions, safeBack, useAtComputer, useBackBlock, useGuideCovering } from '@tastic/shell'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import type { Action, Dispatch } from 'redux'

import { ROUND_OVER_DIALOG_HOLD_MS } from '@/shared/match/constants'
import { seatAreasShown } from '@/shared/match/seatAreas'
import type { GamePhase, Places, Player, RoundOutcome } from '@/shared/match/types'
import { useGameSound } from '@/shared/useGameSound'

// A match's flow around whichever game is being played: everything a round screen does besides
// running its own game. Split in two because the game's state hook sits between them: it needs
// `paused` from useMatchControls, and useMatchFlow needs the round's phase and outcome from it. Both
// Every game's round screen uses the pair, so all their matches behave the same.

export interface MatchControls {
  settingsOpen: boolean
  setSettingsOpen: (open: boolean) => void
  // The same, as callbacks that never change, so a round screen can hand them to MatchOverlays
  // without making it re-render on every tick.
  openSettings: () => void
  closeSettings: () => void
  matchOver: boolean
  setMatchOver: (over: boolean) => void
  confirmVisible: boolean
  requestBack: () => void
  cancelBack: () => void
  backgroundPaused: boolean
  resume: () => void
  // Quit Match?'s and Paused's Quit: leaves the match, past the back block.
  quit: () => void
  // The first match's How to Play cards are over the board, or about to be (the shell's useGuideCovering).
  guideCovering: boolean
  // Settings, Quit Match?, the Paused dialog or How to Play is up: the game's steps (and clock) stop.
  paused: boolean
  // Told the round's phase by useMatchFlow, which is the first to know it.
  trackPhase: (phase: GamePhase) => void
}

// Before the game's state hook: the dialogs that pause a match.
export function useMatchControls(roundHistory: RoundOutcome[]): MatchControls {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const openSettings = useCallback(() => setSettingsOpen(true), [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  // True once either player quits from a round card: the match is over, and it stays over.
  const [matchOver, setMatchOver] = useState(false)
  // The round's phase, kept here because the game's state, which holds it, is declared after this
  // hook. State, not a ref: the back gate below reads it while rendering, and a ref set in
  // useMatchFlow's effect would leave that gate a render behind until something else re-rendered.
  const [phase, trackPhase] = useState<GamePhase>('onboarding')
  // Asked only once there's a score to lose and we're not already in the round-over result card:
  // the first round's back exits at once, and once the round is over, the result card's own Quit/
  // Back buttons take the user straight back without a second confirmation layer. This avoids the
  // weird double-quit flow where a result-card back press opens a "Quit Match?" dialog that then
  // makes it look like the only way out is to go through another confirmation, even though the
  // card itself already offers the same exit path.
  const shouldConfirmBack = roundHistory.length > 0 && !matchOver && phase !== 'roundOver'
  const { confirmVisible, requestBack, cancelBack } = useQuitConfirmation(() => shouldConfirmBack, safeBack)
  // While it would ask, Android's back and the browser's back open Quit Match? too (audit F093).
  // @tastic/shell's useBackBlock holds the route, and its quit() is Quit Match?'s and Paused's Quit,
  // which gets past the block (this file had its own copy until the shell took it, 2026-11-12).
  const quit = useBackBlock(shouldConfirmBack, requestBack)
  // The How to Play cards over the first match: it waits, countdown and all, until they're closed.
  const guideCovering = useGuideCovering()
  // Leaving the app mid-match latches a pause that only the Paused dialog's Resume clears (see
  // @tastic/core's useBackgroundPause). Skipped once the round is over, or while a dialog already
  // holds the pause.
  const { backgroundPaused, resume } = useBackgroundPause(() => phase !== 'roundOver' && !settingsOpen && !confirmVisible && !guideCovering)
  // Keeps the screen awake while a match is up, unless Keep Awake is off in Settings (@rific/core's,
  // from Providers.tsx's KeepAwakeBridge). The OS auto-lock only counts touches, so keyboard
  // steering or watching the CPU could otherwise let a release build lock mid-match.
  useKeepAwake('game')
  return { settingsOpen, setSettingsOpen, openSettings, closeSettings, matchOver, setMatchOver, confirmVisible, requestBack, cancelBack, backgroundPaused, resume, quit, guideCovering, paused: settingsOpen || confirmVisible || backgroundPaused || guideCovering, trackPhase }
}

export interface UseMatchFlowParams {
  controls: MatchControls
  phase: GamePhase
  outcome: RoundOutcome | null
  humanPlayers: readonly Player[]
  // A party round's seats that are out so far (see MatchOverlays).
  out?: Places
  rematch: () => void
  onRoundOutcome: (outcome: RoundOutcome) => void
  onBegin: () => void
  // MatchScreen's: plays rematch, or the next round on the window's size now (MatchRoundProps.onNextRound).
  onNextRound: (rematch: () => void) => void
  // How long the round's end plays out on the board before its result card shows, read once when
  // the round ends (Trap waits for the slower crashed trail's death sequence).
  resultDelayMs: () => number
}

// After the game's state hook: what happens when a round ends and how the next one starts.
export function useMatchFlow({ controls, phase, outcome, humanPlayers, out, rematch, onRoundOutcome, onBegin, onNextRound, resultDelayMs }: UseMatchFlowParams) {
  const { matchOver, setMatchOver, paused, trackPhase } = controls
  const dispatch = useDispatch<Dispatch<Action>>()

  useEffect(() => {
    trackPhase(phase)
  }, [phase, trackPhase])

  useEffect(() => {
    if (phase === 'playing') onBegin()
  }, [phase, onBegin])

  const vibration = useVibration()
  const vibrationRef = useRef(vibration)
  useEffect(() => {
    vibrationRef.current = vibration
  }, [vibration])

  // The crash sound lands the instant the round ends, with the board freezing on that same frame;
  // the win or draw jingle lands later, with the result card.
  const playCrash = useGameSound(require('../../../assets/sounds/crash.wav'))
  const playWin = useGameSound(require('../../../assets/sounds/win.wav'))
  const playDraw = useGameSound(require('../../../assets/sounds/draw.wav'))
  const soundRef = useRef({ playCrash, playWin, playDraw })
  useEffect(() => {
    soundRef.current = { playCrash, playWin, playDraw }
  }, [playCrash, playWin, playDraw])

  // Reports a just-finished round upward, once, on the phase change into roundOver.
  const prevPhaseRef = useRef(phase)
  useEffect(() => {
    if (prevPhaseRef.current !== 'roundOver' && phase === 'roundOver') {
      vibrationRef.current.notification()
      soundRef.current.playCrash()
      if (outcome) onRoundOutcome(outcome)
    }
    prevPhaseRef.current = phase
  }, [phase, outcome, onRoundOutcome])

  // Each seat going out while the rest play on sounds and buzzes as it does, as the round's end does above.
  const outCount = out ? Object.keys(out).length : 0
  const prevOutCountRef = useRef(outCount)
  useEffect(() => {
    if (phase === 'playing' && outCount > prevOutCountRef.current) {
      vibrationRef.current.notification()
      soundRef.current.playCrash()
    }
    prevOutCountRef.current = outCount
  }, [phase, outCount])

  // The result card waits for the round's end to play out on the board, then shows. Which humans have
  // pressed Play Again resets with it, so a new round over never opens already "ready".
  const [showResultDialog, setShowResultDialog] = useState(false)
  const [rematchReady, setRematchReady] = useState<Partial<Record<Player, boolean>>>({})
  const resultDelayRef = useRef(resultDelayMs)
  useEffect(() => {
    resultDelayRef.current = resultDelayMs
  }, [resultDelayMs])
  useEffect(() => {
    if (phase !== 'roundOver') return
    const timer = setTimeout(() => setShowResultDialog(true), resultDelayRef.current() + ROUND_OVER_DIALOG_HOLD_MS)
    // Reset when the phase next leaves roundOver (Play Again) or on unmount, so the next round over
    // starts hidden and waits its own delay again.
    return () => {
      clearTimeout(timer)
      setShowResultDialog(false)
      setRematchReady({})
    }
  }, [phase])

  useEffect(() => {
    if (!showResultDialog || !outcome) return
    if (outcome.type === 'win') soundRef.current.playWin()
    else soundRef.current.playDraw()
  }, [showResultDialog, outcome])

  const handleQuit = useCallback(() => setMatchOver(true), [setMatchOver])
  const handleRequestRematch = useCallback((player: Player) => setRematchReady((ready) => ({ ...ready, [player]: true })), [setRematchReady])

  // At a computer (the shell's useAtComputer) the back and settings chips stay up in the page's top
  // corners for the whole match, so there's always a way out or into Settings; on a phone or tablet
  // they only show between rounds.
  const atComputer = useAtComputer()
  const controlsVisible = atComputer || phase === 'onboarding' || (phase === 'roundOver' && showResultDialog) || matchOver

  // While the players' dashed areas are up (the countdown, more than one person's result cards), the board's
  // colored edge fades out (seatAreasShown).
  const edgeHidden = seatAreasShown(phase === 'onboarding', phase === 'roundOver' && showResultDialog && !matchOver, humanPlayers.length)

  // Live, unpaused play, for @tastic/shell's Providers.tsx EdgeGuardBridge (the one useEdgeGestureGuard call).
  // Reset on unmount too, so leaving mid-round by any path can't leave Edge Guard stuck on.
  useEffect(() => {
    dispatch(liveplayActions.setActivelyPlaying(phase === 'playing' && !paused))
    return () => {
      dispatch(liveplayActions.setActivelyPlaying(false))
    }
  }, [phase, paused, dispatch])

  // No toast stays up during live play: a quick Play Again would otherwise carry a round over's
  // unlock toasts past the countdown into the next round.
  const { clear: clearToasts } = useToast()
  useEffect(() => {
    if (phase === 'playing') clearToasts()
  }, [phase, clearToasts])

  // Play Again starts the next round once every human in this one has pressed it (against the CPU,
  // just player 1), on the window's size now (onNextRound). Guarded on matchOver so a Quit landing with an
  // agreed rematch still ends it.
  useEffect(() => {
    if (phase !== 'roundOver' || matchOver) return
    if (humanPlayers.every((p) => rematchReady[p])) onNextRound(rematch)
  }, [phase, matchOver, humanPlayers, rematchReady, rematch, onNextRound])

  return { showResultDialog, rematchReady, handleQuit, handleRequestRematch, controlsVisible, atComputer, edgeHidden }
}
