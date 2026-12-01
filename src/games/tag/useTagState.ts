import { computeGridSize, type Direction } from '@tastic/grid'
import { useCallback, useEffect, useRef, useState } from 'react'

import { safeAreaMask } from '@/shared/match/safeArea'
import type { Player } from '@/shared/match/types'

import { TAG_HEAT_MS, TAG_MAX_CLOCK_STEP_MS } from './constants'
import { playTagCpus, type TagCpuDifficulty } from './cpu'
import { applyTagActivation, applyTagTurn, createTagState, finishTagOnTime, finishTagWithoutPeople, heatTicksLeft, startTag, tickTag } from './engine'
import type { TagEvents, TagLayout, TagOptions, TagState } from './types'

const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 }

export interface UseTagStateParams {
  // Every seat in the round: two, or a party's three or four.
  seats: readonly Player[]
  // The board's size in px, measured once when the round screen mounts.
  width: number
  height: number
  cellPx: number
  // Milliseconds per step.
  intervalMs: number
  layout: TagLayout
  p1OnRight: boolean
  options: TagOptions
  // Who starts the next round as It (the round screen takes turns).
  startingIt: Player
  // The seats the CPU has, in seat order: none of them, seat 2, or any of a party's but seat 1.
  cpuSeats: readonly Player[]
  cpuDifficulty: TagCpuDifficulty
  // A dialog is up or the app is in the background: the steps and the clock both stop.
  paused: boolean
  // MatchScreen's safe-area insets in px: all zero unless the round plays under them (Full Screen),
  // when no powerup box goes under a cutout (safeAreaMask).
  safeAreaInsetsPx?: { top: number; right: number; bottom: number; left: number }
}

interface RoundState {
  round: TagState
  // Round time played so far, for the clock.
  elapsedMs: number
}

// One Tag round on screen: the engine played a little every frame by elapsed time (so its pace
// doesn't depend on the display's refresh rate, and each rider steps on its own clock), the CPUs'
// turns (and powerups) decided at the start of each tick, and the clock run alongside, ending the
// round when it's up. A party's Hot Potato has its heats' clock, kept by the engine, instead, and ends
// when its last person goes out.
export function useTagState({ seats, width, height, cellPx, intervalMs, layout, p1OnRight, options, startingIt, cpuSeats, cpuDifficulty, paused, safeAreaInsetsPx = NO_INSETS }: UseTagStateParams) {
  const fresh = useCallback((): RoundState => {
    const grid = computeGridSize(width, height, cellPx)
    return { round: createTagState({ seats, grid, layout, p1OnRight, rule: options.rule, arena: options.arena, it: startingIt, cellPx, intervalMs, unsafe: safeAreaMask(grid, cellPx, safeAreaInsetsPx) }), elapsedMs: 0 }
  }, [seats, width, height, cellPx, layout, p1OnRight, options.rule, options.arena, startingIt, intervalMs, safeAreaInsetsPx])
  const [state, setState] = useState(fresh)
  // The round as played: the frame loop moves the riders' strides on every frame, but React only
  // gets a new state when something on screen changes (a step, a tick, a daze, the clock's second).
  // A frame it doesn't get loses its events, so anything that has one (a tag, a box, a daze) has to
  // count as a change.
  const liveRef = useRef(state)
  const commit = useCallback((next: RoundState) => {
    liveRef.current = next
    setState(next)
  }, [])
  const update = useCallback(
    (change: (round: TagState) => TagState) => {
      const live = liveRef.current
      const round = change(live.round)
      if (round !== live.round) commit({ ...live, round })
    },
    [commit]
  )

  // A swipe goes into the round as played without a render: nothing on screen shows a queued turn,
  // the frame loop reads liveRef, and the next step it takes commits it along with everything else.
  // Rendering the round for each swipe kept a slower phone's JS thread busy right when a step was due.
  const turn = useCallback((seat: Player, direction: Direction) => {
    const live = liveRef.current
    const round = applyTagTurn(live.round, seat, direction)
    if (round !== live.round) liveRef.current = { ...live, round }
  }, [])

  // A person using their powerup (a tap or their powerup key).
  const activate = useCallback((seat: Player) => update((round) => applyTagActivation(round, seat)), [update])

  const beginPlaying = useCallback(() => update(startTag), [update])

  const rematch = useCallback(() => commit(fresh()), [commit, fresh])

  // The clock's time left: the heat's, where the round has them, or the round's.
  const roundMs = options.roundSeconds * 1000
  const msLeft = useCallback(
    ({ round, elapsedMs }: RoundState) => {
      const ticks = heatTicksLeft(round)
      // A heat is a whole number of ticks, a few ms either side of TAG_HEAT_MS.
      return ticks === null ? Math.max(0, roundMs - elapsedMs) : Math.min(TAG_HEAT_MS, ticks * intervalMs)
    },
    [roundMs, intervalMs]
  )

  const phase = state.round.phase
  useEffect(() => {
    if (phase !== 'playing' || paused) return
    let active = true
    let frame: number | null = null
    let lastFrame: number | null = null

    const loop = (timestamp: number) => {
      if (!active) return
      const dt = lastFrame === null ? 0 : Math.min(timestamp - lastFrame, TAG_MAX_CLOCK_STEP_MS)
      lastFrame = timestamp
      if (dt > 0) {
        const live = liveRef.current
        const elapsedMs = Math.min(roundMs, live.elapsedMs + dt)
        let round = live.round
        const events: TagEvents = { tagged: null, dazed: [], collected: [] }
        let left = dt / intervalMs
        // A tick at a time, so the CPUs decide at the start of each one.
        while (left > 0 && round.phase === 'playing') {
          if (round.sinceTick === 0) round = playTagCpus(round, cpuSeats, cpuDifficulty)
          const part = Math.min(left, 1 - round.sinceTick)
          round = tickTag(round, options.powerups, Math.random, part)
          left -= part
          if (round.events.tagged !== null) events.tagged = round.events.tagged
          events.dazed.push(...round.events.dazed)
          events.collected.push(...round.events.collected)
          round = finishTagWithoutPeople(round, cpuSeats)
        }
        round = { ...round, events }
        if (round.phase === 'playing' && round.heatEndsAt === null && elapsedMs >= roundMs) round = finishTagOnTime(round, options.rule)
        const next = { round, elapsedMs }
        const was = live.round
        const moved = (seat: Player) => round.players[seat]!.recent !== was.players[seat]!.recent || round.players[seat]!.dazedThrough !== was.players[seat]!.dazedThrough
        const shown = round.phase !== was.phase || round.tick !== was.tick || round.it !== was.it || round.pickups !== was.pickups || seats.some(moved) || Math.ceil(msLeft(next) / 1000) !== Math.ceil(msLeft(live) / 1000)
        if (shown) commit(next)
        else liveRef.current = next
      }
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => {
      active = false
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [phase, paused, seats, intervalMs, options, roundMs, msLeft, cpuSeats, cpuDifficulty, commit])

  return { state: state.round, turn, activate, beginPlaying, rematch, timeLeftMs: msLeft(state) }
}
