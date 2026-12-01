import { computeGridSize, type Direction } from '@tastic/grid'
import { useCallback, useEffect, useRef, useState } from 'react'

import { safeAreaMask } from '@/shared/match/safeArea'
import type { Player } from '@/shared/match/types'

import { TURF_MAX_CLOCK_STEP_MS } from './constants'
import { playTurfCpus, type TurfCpuDifficulty, type TurfCpuPlans } from './cpu'
import { applyTurfActivation, applyTurfTurn, createTurfState, finishTurfForCpus, finishTurfOnTime, noEvents, startTurf, tickTurf } from './engine'
import type { TurfLayout, TurfOptions, TurfState } from './types'

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }

export interface UseTurfStateParams {
  // Every seat in the round (MatchRoundProps.seats).
  seats: readonly Player[]
  // The board's size in px, measured once when the round screen mounts.
  width: number
  height: number
  cellPx: number
  // Milliseconds per step, already scaled to cellPx.
  intervalMs: number
  layout: TurfLayout
  p1OnRight: boolean
  options: TurfOptions
  // The seats the CPU has, in seat order (MatchRoundProps.cpuSeats), and its level.
  cpuSeats: readonly Player[]
  cpuDifficulty: TurfCpuDifficulty
  // A dialog is up or the app is in the background: the steps and the clock both stop.
  paused: boolean
  // MatchScreen's safe-area insets in px: all zero unless the round plays under them (Full Screen),
  // when no powerup box goes under a cutout (safeAreaMask).
  safeAreaInsetsPx?: { top: number; right: number; bottom: number; left: number }
}

interface RoundState {
  round: TurfState
  // Each CPU's current loop, kept next to the round they're riding in.
  plans: TurfCpuPlans
  // Round time played so far, for the clock.
  elapsedMs: number
}

// One Turf round on screen: the engine stepped on an animation-frame loop, every CPU's turn (and its
// powerup) decided right before each step it plays in, and the clock run alongside, ending the round
// when it's up. A party round also ends when the last person in it goes out.
export function useTurfState({ seats, width, height, cellPx, intervalMs, layout, p1OnRight, options, cpuSeats, cpuDifficulty, paused, safeAreaInsetsPx = NO_INSETS }: UseTurfStateParams) {
  const fresh = useCallback((): RoundState => {
    const grid = computeGridSize(width, height, cellPx)
    return { round: createTurfState({ grid, layout, seats, p1OnRight, arena: options.arena, unsafe: safeAreaMask(grid, cellPx, safeAreaInsetsPx) }), plans: {}, elapsedMs: 0 }
  }, [seats, width, height, cellPx, layout, p1OnRight, options.arena, safeAreaInsetsPx])
  const [state, setState] = useState(fresh)
  // The round as played, in the frame loop below: React gets a new state when something on screen
  // changes (a tick, the clock's second). Ticks used to run inside setState updaters, so inside
  // React's render of the round, the CPU's turn with them (as in Trap's useGameState).
  const liveRef = useRef(state)
  const commit = useCallback((next: RoundState) => {
    liveRef.current = next
    setState(next)
  }, [])
  const update = useCallback(
    (change: (round: TurfState) => TurfState) => {
      const live = liveRef.current
      const round = change(live.round)
      if (round !== live.round) commit({ ...live, round })
    },
    [commit]
  )

  // A swipe waits here for the next tick, which queues it (applyTurfTurn) before stepping, rather than
  // rendering the round itself: nothing on screen shows a queued turn, and rendering the round for
  // each swipe kept a slower phone's JS thread busy right when the next tick was due (Trap's
  // useGameState does the same). Emptied when the loop starts: the input layers are off during the
  // countdown and a pause, so anything still here then landed as a round ended or a pause began.
  const turnsRef = useRef<{ seat: Player; direction: Direction }[]>([])
  const turn = useCallback((seat: Player, direction: Direction) => {
    turnsRef.current.push({ seat, direction })
  }, [])

  // A person using their powerup (a tap or their powerup key).
  const activate = useCallback((seat: Player) => update((round) => applyTurfActivation(round, seat)), [update])

  const beginPlaying = useCallback(() => update(startTurf), [update])

  const rematch = useCallback(() => commit(fresh()), [commit, fresh])

  const phase = state.round.phase
  const sinceStepRef = useRef(0)

  useEffect(() => {
    if (phase !== 'playing' || paused) return
    let active = true
    let frame: number | null = null
    let lastFrame: number | null = null
    turnsRef.current = []
    const roundMs = options.roundSeconds * 1000
    const secondsLeft = (elapsedMs: number) => Math.ceil((roundMs - elapsedMs) / 1000)

    const loop = (timestamp: number) => {
      if (!active) return
      const dt = lastFrame === null ? 0 : Math.min(timestamp - lastFrame, TURF_MAX_CLOCK_STEP_MS)
      lastFrame = timestamp
      const live = liveRef.current
      if (dt > 0 && live.round.phase === 'playing') {
        sinceStepRef.current += dt
        const steps = Math.floor(sinceStepRef.current / intervalMs)
        sinceStepRef.current -= steps * intervalMs
        const elapsedMs = Math.min(roundMs, live.elapsedMs + dt)
        let { round, plans } = live
        if (steps > 0) {
          const turns = turnsRef.current
          turnsRef.current = []
          round = turns.reduce((r, t) => applyTurfTurn(r, t.seat, t.direction), round)
          // Every tick's events, when a slow frame plays more than one, so a crash in the first
          // still sounds.
          const events = noEvents(round.seats)
          for (let i = 0; i < steps && round.phase === 'playing'; i++) {
            const { out } = round
            if (cpuSeats.length > 0) {
              const decided = playTurfCpus(round, cpuSeats, cpuDifficulty, plans, options)
              round = decided.state
              plans = decided.plans
            }
            round = finishTurfForCpus(tickTurf(round, options), cpuSeats, out)
            for (const seat of round.seats) events.captured[seat]! += round.events.captured[seat]!
            events.crashed.push(...round.events.crashed)
            events.sentHome.push(...round.events.sentHome)
            events.collected.push(...round.events.collected)
          }
          round = { ...round, events }
        }
        if (round.phase === 'playing' && elapsedMs >= roundMs) round = finishTurfOnTime(round)
        const next = { round, plans, elapsedMs }
        if (round !== live.round || secondsLeft(elapsedMs) !== secondsLeft(live.elapsedMs)) commit(next)
        else liveRef.current = next
      }
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => {
      active = false
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [phase, paused, intervalMs, options, cpuSeats, cpuDifficulty, commit])

  const timeLeftMs = Math.max(0, options.roundSeconds * 1000 - state.elapsedMs)
  return { state: state.round, turn, activate, beginPlaying, rematch, timeLeftMs }
}
