import { useCallback, useEffect, useRef, useState } from 'react'

import { MAX_TICK_DT_MS, SPEED_RAMP_DECREMENT_MS, SPEED_RAMP_MIN_INTERVAL_MS, SPEED_TIER_INTERVAL_MS, TRAIL_SPEED_RATE } from '@/games/trap/constants/game'
import { Direction, GameState, OrientationMode, Player, PlayerMap, RoundSettings } from '@/games/trap/types'
import { playCpus } from '@/games/trap/utils/cpuAi'
import { applyActivation, applyTurnIntent, buildPortalLookup, computeTickIntervalMs, createInitialGameState, endWithoutPeople, startPlaying, tickGame } from '@/games/trap/utils/gameEngine'
import { GRID_CELL_PX, scaleMsForCellPx } from '@/shared/match/constants'
import { cpuSeatsFor, TWO_SEATS } from '@/shared/match/types'

// The round as shown, and the interval the last tick advanced by: exposed so the board can animate
// each player's head gliding into its new cell over exactly that duration (see GameBoard.tsx) instead
// of snapping, which is what made a low-ish tick rate read as choppy even though the underlying step
// rate was unchanged.
interface ShownRound {
  state: GameState
  tickIntervalMs: number
}

// How many ticks a frame may play to catch up after the JS thread was busy; any more are dropped.
const MAX_CATCH_UP_TICKS = 4

// orientationMode/p1OnRight are passed separately rather than read off `settings` - they're
// derived live from the device's own physical tilt (see useOrientationState), not a stored
// setting. safeAreaInsetsPx defaults to all-zero - see GameRound's own comment on GameRoundProps
// for why the caller is what decides whether it's actually the device's real insets or zeroed out.
// paused (Settings, the quit confirmation or the Paused dialog is open, see GameRound) halts the tick
// loop below without leaving 'playing'. seats is every rider in the round, a round for two by default, and
// cpuSeats the ones the CPU has, seat 2 of a round against it by default (the same arrays from one render
// to the next, as MatchRoundProps' are).
export function useGameState(width: number, height: number, settings: RoundSettings, colors: PlayerMap<string>, orientationMode: OrientationMode, p1OnRight: boolean, safeAreaInsetsPx: { top: number; right: number; bottom: number; left: number } = { top: 0, right: 0, bottom: 0, left: 0 }, paused: boolean = false, seats: readonly Player[] = TWO_SEATS, cpuSeats: readonly Player[] = cpuSeatsFor(settings.gameMode)) {
  const { arenaVariant, cpuDifficulty, enabledPowerups, speedRampEnabled, speedTier, trailSpeedTier, wrapEdges } = settings
  const cellPx = GRID_CELL_PX[settings.gridSizeTier]

  // The interval is seeded from the base tier (scaled to the active cell size) so the very first tick
  // has a sane duration to animate against before any real tick has happened yet.
  const fresh = useCallback((): ShownRound => ({ state: createInitialGameState(width, height, orientationMode, colors, cellPx, p1OnRight, arenaVariant, safeAreaInsetsPx, seats), tickIntervalMs: scaleMsForCellPx(SPEED_TIER_INTERVAL_MS[speedTier], cellPx) }), [width, height, orientationMode, colors, cellPx, p1OnRight, arenaVariant, speedTier, safeAreaInsetsPx, seats])
  const [shown, setShown] = useState(fresh)
  // The round as played. Ticks run on it in the frame loop below, and React is handed the result once
  // a frame. They used to run inside setState updaters, so inside React's render of the whole round:
  // on an LG Stylo 6 that held each render up to a quarter of a second (CLAUDE.md, "Android performance
  // on the LG Stylo 6").
  const liveRef = useRef(shown)
  const commit = useCallback((next: ShownRound) => {
    liveRef.current = next
    setShown(next)
  }, [])
  const update = useCallback(
    (change: (state: GameState) => GameState) => {
      const live = liveRef.current
      const state = change(live.state)
      if (state !== live.state) commit({ ...live, state })
    },
    [commit]
  )
  const { state, tickIntervalMs } = shown

  // A swipe waits here for the next tick, which queues it (applyTurnIntent) before stepping, rather
  // than rendering the round itself: nothing on screen shows a queued turn, and rendering the whole
  // round for each swipe kept a slower phone's JS thread busy right when the next tick was due,
  // landing that step late. Emptied when the tick loop starts: the input layers are off during the
  // countdown and a pause, so anything still here then landed as a round ended or a pause began.
  const turnsRef = useRef<{ player: Player; direction: Direction }[]>([])
  const turn = useCallback((player: Player, direction: Direction) => {
    turnsRef.current.push({ player, direction })
  }, [])

  const activate = useCallback((player: Player) => update((s) => applyActivation(s, player)), [update])

  const beginPlaying = useCallback(() => update(startPlaying), [update])

  const rematch = useCallback(() => commit(fresh()), [commit, fresh])

  // ─── Tick loop ──────────────────────────────────────────────────────────
  // Runs only while 'playing' and not paused (the effect's own [state.phase, paused] dependencies
  // tear it down the instant tickGame transitions to 'roundOver' or a dialog opens, same shape as
  // BoxHockey's useGameState physics loop; resuming restarts it with a fresh lastTickRef, so the
  // paused time never lands as one long tick). elapsedRef tracks round time outside React state so
  // the ramp's own interval math (see computeTickIntervalMs) can run synchronously inside the rAF
  // callback.
  const rafRef = useRef<number | null>(null)
  const lastTickRef = useRef<number | null>(null)
  const elapsedRef = useRef(0)
  const accumulatorRef = useRef(0)

  // Round time (the speed ramp's clock) starts over with each round's countdown, not each time the
  // loop below restarts - a pause tears that loop down and back up mid-round, and resuming must not
  // drop the ramp back to its base speed.
  useEffect(() => {
    if (state.phase === 'onboarding') elapsedRef.current = 0
  }, [state.phase])

  useEffect(() => {
    if (state.phase !== 'playing' || paused) return

    let active = true
    lastTickRef.current = null
    turnsRef.current = []
    accumulatorRef.current = 0
    const baseIntervalMs = scaleMsForCellPx(SPEED_TIER_INTERVAL_MS[speedTier], cellPx)
    const decrementMs = scaleMsForCellPx(SPEED_RAMP_DECREMENT_MS, cellPx)
    const minIntervalMs = scaleMsForCellPx(SPEED_RAMP_MIN_INTERVAL_MS, cellPx)
    const trailSpeedRate = TRAIL_SPEED_RATE[trailSpeedTier]
    // A round's portals never change (see GameState's own comment), so one lookup serves every tick.
    const portals = buildPortalLookup(liveRef.current.state.portals)

    const people = seats.filter((seat) => !cpuSeats.includes(seat))

    // One tick of the round: the CPUs decide their turns for THIS tick immediately before it's applied,
    // same cadence a human's queued swipe would land at, so a bot's move and the tick that consumes
    // it commit together, and its board (`occupied`) is the tick's own.
    const playTick = (before: GameState): GameState => {
      if (cpuSeats.length === 0) return tickGame(before, undefined, trailSpeedRate, enabledPowerups, undefined, portals, wrapEdges)
      const { state: decided, occupied } = playCpus(before, cpuSeats, cpuDifficulty, { powerups: enabledPowerups.length > 0, portals, wrapEdges })
      return endWithoutPeople(before, tickGame(decided, occupied, trailSpeedRate, enabledPowerups, undefined, portals, wrapEdges), people)
    }

    const loop = (timestamp: number) => {
      if (!active) return
      if (lastTickRef.current === null) lastTickRef.current = timestamp

      const frameDt = timestamp - lastTickRef.current
      lastTickRef.current = timestamp
      accumulatorRef.current += frameDt

      let { state: round, tickIntervalMs: intervalMs } = liveRef.current
      let ticks = 0
      while (ticks < MAX_CATCH_UP_TICKS && round.phase === 'playing') {
        const nextIntervalMs = computeTickIntervalMs(baseIntervalMs, elapsedRef.current, speedRampEnabled, decrementMs, minIntervalMs)
        if (accumulatorRef.current < nextIntervalMs) break
        intervalMs = nextIntervalMs
        accumulatorRef.current -= intervalMs
        elapsedRef.current += Math.min(intervalMs, MAX_TICK_DT_MS)
        // A catch-up frame's first tick gets every swipe since the last one, in the order they were made.
        const turns = turnsRef.current
        turnsRef.current = []
        round = playTick(turns.reduce((acc, t) => applyTurnIntent(acc, t.player, t.direction), round))
        ticks += 1
      }
      if (ticks === MAX_CATCH_UP_TICKS) accumulatorRef.current = 0
      if (ticks > 0) commit({ state: round, tickIntervalMs: intervalMs })

      rafRef.current = requestAnimationFrame(loop)
    }

    rafRef.current = requestAnimationFrame(loop)

    return () => {
      active = false
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [state.phase, paused, speedTier, speedRampEnabled, seats, cpuSeats, cpuDifficulty, trailSpeedTier, enabledPowerups, wrapEdges, cellPx, commit])

  return { state, turn, activate, beginPlaying, rematch, tickIntervalMs, cellPx }
}
