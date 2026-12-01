import { useCallback, useEffect, useRef, useState } from 'react'

import { SNAKE_SPEED_TIER_INTERVAL_MS } from '@/games/snake/constants/snake'
import { Direction, GamePhase, GridSize, SnakeCount, SnakeGameState, SnakeId, SnakeRoundSettings } from '@/games/snake/types'
import { CpuDifficulty, playSnakeCpus } from '@/games/snake/utils/snakeAi'
import { applySnakePowerupActivation, applySnakeTurnIntent, createInitialSnakeState, endOnceCpusAreAlone, tickSnake } from '@/games/snake/utils/snakeEngine'
import { cpuSeatsFor } from '@/shared/match/types'

// The three ways to play (see the plan's Context section) - lives here rather than in
// types/index.ts since it's a screen/hook-layer routing concern, not part of the pure engine's own
// vocabulary (SnakeGameState/SnakeEntity have no notion of "mode" at all - see snakeEngine.ts's own
// comment on why SnakeEntity deliberately carries no "is this CPU-controlled" field). Same
// precedent as TouchInputLayer.tsx defining its own TouchInputMode locally rather than reaching
// into types/index.ts for it.
export type SnakeMode = 'solo' | 'vsCpu' | 'twoPlayer'

// The same, or a party: three or four players, the CPU any of them but seat 1. Its own type because
// Snake's stats (SnakeMode's, one bucket a mode) don't count a party.
export type SnakeRoundMode = SnakeMode | 'party'

// The most ticks one frame catches up before the rest are dropped.
const MAX_CATCH_UP_TICKS = 4

// Wraps snakeEngine.ts's own SnakeGameState with an outer phase Trap's analogous
// useGameState.ts doesn't need (Trap's own GameState starts life already 'playing' with no
// separate pre-round wrapper at the hook layer - its onboarding countdown is purely a screen-level
// overlay gating input, not a phase this hook tracks). Snake's engine ALSO starts `phase: 'playing'`
// the instant createInitialSnakeState runs (see that function), but the tick loop below must not
// start advancing the round until the screen's own onboarding countdown finishes - hence a second,
// outer phase (GamePhase, from types/index.ts): 'onboarding' (pre-round countdown) → 'playing'
// (beginPlaying called, tick loop runs) → 'gameOver' (the engine's own phase flipped to
// 'roundOver'; tick loop torn down again). The engine's inner `phase` and this outer one are
// deliberately two different fields tracked in two different places - see SnakeGameState's own
// comment in types/index.ts for why the engine itself has no idea an "onboarding" concept exists.
// cellPx/safeAreaInsetsPx default to 1/all-zero (no margin) - see createInitialSnakeState's own
// comment for why: this hook's caller (PlayScreen) is what decides whether safeAreaInsetsPx is
// actually the device's real insets or zeroed out (see that screen's own fullScreen branch).
// `snakeCount` is how many snakes are on the board: Solo is the one true no-rival mode (a single
// simulated snake); Vs CPU and 2 Player both need a second - a bot in one case, a second human in the
// other - and differ only in *who* drives snake 2's turns (see the CPU splice below, and the comment on
// `turn`). A party hands in its three or four. `cpuSeats` is the snakes the CPU drives, snake 2 in Vs CPU
// and whichever of a party's were handed to it, all of them at `cpuDifficulty`.
export function useSnakeState(grid: GridSize, mode: SnakeRoundMode, settings: SnakeRoundSettings, cpuDifficulty: CpuDifficulty, colors?: Partial<Record<SnakeId, string>>, cellPx: number = 1, safeAreaInsetsPx: { top: number; right: number; bottom: number; left: number } = { top: 0, right: 0, bottom: 0, left: 0 }, paused: boolean = false, snakeCount: SnakeCount = mode === 'solo' ? 1 : 2, cpuSeats: readonly SnakeId[] = cpuSeatsFor(mode === 'solo' ? 'twoPlayer' : mode)) {
  const fresh = useCallback(() => createInitialSnakeState(grid, snakeCount, settings, colors, Math.random, cellPx, safeAreaInsetsPx), [grid, snakeCount, settings, colors, cellPx, safeAreaInsetsPx])
  const [state, setState] = useState(fresh)
  // The round as played: ticks run in the frame loop against this, and React gets the result once a
  // frame. They used to run in setState updaters, inside React's render of the round, so the screen's
  // render held every tick it was catching up and the CPU's searches with them: 95ms a render on an LG
  // Stylo 6 (CLAUDE.md, "Android performance on the LG Stylo 6"). Trap's useGameState does the same.
  const liveRef = useRef(state)
  const commit = useCallback((next: SnakeGameState) => {
    liveRef.current = next
    setState(next)
  }, [])
  const update = useCallback(
    (change: (round: SnakeGameState) => SnakeGameState) => {
      const next = change(liveRef.current)
      if (next !== liveRef.current) commit(next)
    },
    [commit]
  )

  // Only the two transitions this hook actually decides on its own - 'onboarding' (beginPlaying
  // not yet called) vs 'playing' (it has). Whether the outer phase has further moved on to
  // 'gameOver' is derived below, not stored here, specifically so that transition never needs its
  // own effect+setState pair (which would fire one render after the state update that causes it,
  // and is exactly the "cascading render" shape React's own effect guidance warns against - see
  // https://react.dev/learn/you-might-not-need-an-effect). Deriving it instead means `phase` reacts
  // to `state.phase` flipping to 'roundOver' in the very same render, no extra render involved.
  const [phaseIntent, setPhaseIntent] = useState<Exclude<GamePhase, 'gameOver'>>('onboarding')

  // The engine flipping its OWN phase to 'roundOver' (set inside tickSnake - see its own outcome
  // resolution) is what ends a round; this derivation just projects that one-way transition into
  // the outer phase the rest of this hook (and the screen) actually watches, so a game-over dialog
  // keyed off `phase` doesn't also need to know about the engine's inner phase field. Never derives
  // the other direction - the outer phase only ever leaves 'gameOver' via `retry` creating a brand
  // new state (which resets `phaseIntent` to 'onboarding', and `state.phase` back to 'playing'
  // along with it).
  const phase: GamePhase = state.phase === 'roundOver' ? 'gameOver' : phaseIntent

  // Turn intent goes through applySnakeTurnIntent unconditionally, regardless of which mode is
  // active or who "should" be controlling `snakeId` - this hook does not gate `turn` by seat. The
  // engine's own applySnakeTurnIntent already no-ops on an unknown/dead snake or outside 'playing',
  // so calling it for a seat nobody is actually driving this mode is always safe, just pointless.
  //
  // Responsibility split (deliberately NOT enforced here): the SCREEN layer decides which
  // TouchInputLayer zones are even wired to invoke this function in the first place -
  //   - Solo: only zone 1 exists at all (TouchInputLayer's `solo` mode) - there is no snake 2 to
  //     misdirect even if something tried.
  //   - Vs CPU: only the near/bottom zone is wired to call `turn(1, ...)`. The far/top zone is
  //     never invoked for input in this mode (see TouchInputLayer's two-zone branch) because the
  //     CPU splice below drives snake 2's pendingDirection directly, every tick, via
  //     applyCpuSnakeTurn - a screen that mistakenly wired the far zone to call `turn(2, ...)` in
  //     Vs CPU would have human input and the CPU fighting over the same seat's pendingDirection.
  //   - 2 Player and a party: every person's zone calls `turn` with their own seat's id. A party's CPU
  //     seats have no zone, like Vs CPU's.
  // In short: `turn` is a dumb, always-available choke point; *wiring* is what makes a given seat
  // human-controlled, CPU-controlled, or unreachable in a given mode, and that wiring lives in the
  // screen/TouchInputLayer layer, not here. `activate` below shares this exact same shape.
  //
  // A swipe waits in turnsRef for the next tick, which queues it (applySnakeTurnIntent) before
  // stepping, rather than going through setState itself: nothing on screen shows a queued turn, and
  // rendering the game for each swipe kept a slower phone's JS thread busy right when the next tick
  // was due (Trap's useGameState does the same). Emptied when the tick loop starts: the input layers
  // are off during the countdown and a pause, so anything still here then landed as a game ended or
  // a pause began.
  const turnsRef = useRef<{ snakeId: SnakeId; direction: Direction }[]>([])
  const turn = useCallback((snakeId: SnakeId, direction: Direction) => {
    turnsRef.current.push({ snakeId, direction })
  }, [])

  // Human powerup activation (tap/activate-key - see TouchInputLayer.tsx/KeyboardInputLayer.tsx) -
  // same dumb, always-available choke point as `turn` above, and the same "wiring, not this
  // function, decides who can reach it" responsibility split.
  const activate = useCallback((snakeId: SnakeId) => update((s) => applySnakePowerupActivation(s, snakeId)), [update])

  const beginPlaying = useCallback(() => {
    setPhaseIntent((p) => (p === 'onboarding' ? 'playing' : p))
  }, [])

  const retry = useCallback(() => {
    commit(fresh())
    setPhaseIntent('onboarding')
  }, [commit, fresh])

  // ─── Tick loop ──────────────────────────────────────────────────────────
  // Same rAF variable-tick-rate loop structure as Trap's useGameState.ts: runs only while the
  // (outer) phase is 'playing', torn down the instant it leaves - whether that's forward into
  // 'gameOver' (round ended) or backward into 'onboarding' (retry). lastTickRef is reset fresh every
  // time the effect (re)starts, exactly like Trap's lastTickRef reset on mount, so a fresh
  // round never fires its first tick early against a stale timestamp from a previous round.
  // Also halts while `paused` (a dialog or a background pause, see PlayScreen.tsx); a resume restarts with
  // lastTickRef null, so the first tick after it waits a full interval.
  const rafRef = useRef<number | null>(null)
  const lastTickRef = useRef<number | null>(null)
  const accumulatorRef = useRef(0)

  const tickIntervalMs = SNAKE_SPEED_TIER_INTERVAL_MS[settings.speedTier]
  const hasPowerups = settings.enabledPowerups.length > 0

  useEffect(() => {
    if (phase !== 'playing' || paused) return

    let active = true
    lastTickRef.current = null
    accumulatorRef.current = 0
    turnsRef.current = []

    // One tick of the round. Each CPU decides its powerup and its turn for THIS tick immediately before
    // it's played, the same cadence a human's queued tap-then-swipe would land at.
    const playTick = (before: SnakeGameState): SnakeGameState => endOnceCpusAreAlone(tickSnake(playSnakeCpus(before, cpuSeats, cpuDifficulty, hasPowerups), Math.random), cpuSeats)

    const loop = (timestamp: number) => {
      if (!active) return
      if (lastTickRef.current === null) lastTickRef.current = timestamp

      const frameDt = timestamp - lastTickRef.current
      lastTickRef.current = timestamp
      accumulatorRef.current += frameDt

      let round = liveRef.current
      let ticks = 0
      while (accumulatorRef.current >= tickIntervalMs && ticks < MAX_CATCH_UP_TICKS && round.phase === 'playing') {
        accumulatorRef.current -= tickIntervalMs
        // A catch-up frame's first tick gets every swipe since the last one, in the order they were made.
        const turns = turnsRef.current
        turnsRef.current = []
        round = playTick(turns.reduce((acc, t) => applySnakeTurnIntent(acc, t.snakeId, t.direction), round))
        ticks += 1
      }
      if (ticks === MAX_CATCH_UP_TICKS) accumulatorRef.current = 0
      if (ticks > 0) commit(round)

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
  }, [phase, paused, cpuSeats, cpuDifficulty, tickIntervalMs, hasPowerups, commit])

  return { state, turn, activate, beginPlaying, retry, tickIntervalMs }
}
