import { act, renderHook } from '@testing-library/react-native'

import { type Player, TWO_SEATS } from '@/shared/match/types'

import { DEFAULT_TURF_OPTIONS } from '../constants'
import type { TurfOptions } from '../types'
import { useTurfState, type UseTurfStateParams } from '../useTurfState'

// Whether each tick ran inside React's render of the round (see the last test).
let mockRendering = false
const mockTicks: boolean[] = []
jest.mock('../engine', () => {
  const engine = jest.requireActual('../engine')
  return {
    ...engine,
    tickTurf: (...args: unknown[]) => {
      mockTicks.push(mockRendering)
      return engine.tickTurf(...args)
    }
  }
})

// A requestAnimationFrame that advances with Jest's fake timers, as in Trap's useGameState tests.
function installFakeRaf() {
  let nextId = 1
  const rafGlobal = globalThis as unknown as { requestAnimationFrame: (cb: (t: number) => void) => number; cancelAnimationFrame: (id: number) => void }
  rafGlobal.requestAnimationFrame = (cb: (t: number) => void) => {
    setTimeout(() => cb(Date.now()), 16)
    return nextId++
  }
  rafGlobal.cancelAnimationFrame = () => {}
}

const NO_CPUS: readonly Player[] = []
const SEAT_TWO: readonly Player[] = [2]
const SEATS_TWO_AND_FOUR: readonly Player[] = [2, 4]
const SEATS_TWO_TO_FOUR: readonly Player[] = [2, 3, 4]

const PARAMS: UseTurfStateParams = { seats: TWO_SEATS, width: 400, height: 800, cellPx: 8, intervalMs: 50, layout: 'faceToFace', p1OnRight: false, options: DEFAULT_TURF_OPTIONS, cpuSeats: NO_CPUS, cpuDifficulty: 'hard', paused: false }

const PARTY: UseTurfStateParams = { ...PARAMS, seats: [1, 2, 3, 4] }

const PARAMS_VS_CPU: UseTurfStateParams = { ...PARAMS, cpuSeats: SEAT_TWO }

// The CPUs' dice, the same every run.
function seedRandom(seed: number) {
  let a = seed
  jest.spyOn(Math, 'random').mockImplementation(() => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  })
}

describe('useTurfState', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    installFakeRaf()
  })

  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it('waits for beginPlaying', async () => {
    const { result } = await renderHook(() => useTurfState(PARAMS))
    const start = result.current.state.players[1].head
    await act(async () => {
      jest.advanceTimersByTime(1000)
    })
    expect(result.current.state.phase).toBe('onboarding')
    expect(result.current.state.players[1].head).toEqual(start)
  })

  it('takes a quick double swipe on the next two ticks without rendering for either', async () => {
    let renders = 0
    const { result } = await renderHook(() => {
      renders += 1
      return useTurfState(PARAMS)
    })
    await act(async () => {
      result.current.beginPlaying()
    })
    const start = result.current.state.players[1]
    const across = start.direction === 'up' || start.direction === 'down' ? 'left' : 'up'
    const back = ({ up: 'down', down: 'up', left: 'right', right: 'left' } as const)[start.direction]
    const rendersBefore = renders
    await act(async () => {
      result.current.turn(1, across)
      result.current.turn(1, back)
    })
    expect(renders).toBe(rendersBefore)
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    // A U-turn: across one cell, then back the way it came. Without the second slot it would still be
    // riding across.
    const p1 = result.current.state.players[1]
    expect(p1.alive).toBe(true)
    expect(p1.direction).toBe(back)
    if (across === 'left') expect(p1.head.x).toBe(start.head.x - 1)
    else expect(p1.head.y).toBe(start.head.y - 1)
  })

  it('takes a turn from each of four riders inside one tick, without rendering for any', async () => {
    let renders = 0
    const { result } = await renderHook(() => {
      renders += 1
      return useTurfState(PARTY)
    })
    await act(async () => {
      result.current.beginPlaying()
    })
    // The pinwheel: up, down, left and right. Each turns a quarter turn to its right.
    const turns = { 1: 'right', 2: 'left', 3: 'up', 4: 'down' } as const
    const rendersBefore = renders
    await act(async () => {
      for (const seat of PARTY.seats) result.current.turn(seat, turns[seat])
    })
    expect(renders).toBe(rendersBefore)
    await act(async () => {
      jest.advanceTimersByTime(100)
    })
    for (const seat of PARTY.seats) expect(result.current.state.players[seat]!.direction).toBe(turns[seat])
  })

  it('keeps a count of claims for every seat in the round', async () => {
    const { result } = await renderHook(() => useTurfState({ ...PARTY, seats: [1, 2, 3] }))
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(200)
    })
    expect(result.current.state.events.captured).toEqual({ 1: 0, 2: 0, 3: 0 })
  })

  it('steps at its interval once playing', async () => {
    const { result } = await renderHook(() => useTurfState(PARAMS))
    const startY = result.current.state.players[1].head.y
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    // About ten 50ms steps, give or take the frame the loop starts on.
    const moved = startY - result.current.state.players[1].head.y
    expect(moved).toBeGreaterThanOrEqual(8)
    expect(moved).toBeLessThanOrEqual(10)
  })

  it('stops the steps and the clock while paused', async () => {
    const { result, rerender } = await renderHook((props: UseTurfStateParams) => useTurfState(props), { initialProps: PARAMS })
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(200)
    })
    await rerender({ ...PARAMS, paused: true })
    const head = result.current.state.players[1].head
    const timeLeft = result.current.timeLeftMs
    await act(async () => {
      jest.advanceTimersByTime(1000)
    })
    expect(result.current.state.players[1].head).toEqual(head)
    expect(result.current.timeLeftMs).toBe(timeLeft)
  })

  it('ends the round on the clock', async () => {
    // 'home' so nobody's crash ends it first: both riders just keep going.
    const options: TurfOptions = { arena: 'open', crash: 'home', ownTrailDeadly: true, powerups: [], roundSeconds: 1 }
    const { result } = await renderHook(() => useTurfState({ ...PARAMS, options }))
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(1200)
    })
    expect(result.current.state.phase).toBe('roundOver')
    expect(result.current.state.outcome?.reason).toBe('time')
    expect(result.current.timeLeftMs).toBe(0)
  })

  it('lets the CPU steer seat 2', async () => {
    const { result } = await renderHook(() => useTurfState({ ...PARAMS_VS_CPU, options: { ...DEFAULT_TURF_OPTIONS, crash: 'home' } }))
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(4000)
    })
    // Riding straight down from its start, it would have long since claimed nothing; a CPU loops and
    // claims ground.
    expect(result.current.state.ground[2]).toBeGreaterThan(49)
  })

  it('lets the CPU steer its seats of a party, and leaves the people theirs', async () => {
    seedRandom(7)
    const { result } = await renderHook(() => useTurfState({ ...PARTY, width: 800, height: 1000, cpuSeats: SEATS_TWO_AND_FOUR, options: { ...DEFAULT_TURF_OPTIONS, crash: 'home' } }))
    const start = result.current.state
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(1000)
    })
    // Everyone's moving, the people straight on as they were.
    for (const seat of PARTY.seats) expect(result.current.state.players[seat]!.head).not.toEqual(start.players[seat]!.head)
    for (const seat of [1, 3] as const) expect(result.current.state.players[seat]!.direction).toBe(start.players[seat]!.direction)
    await act(async () => {
      jest.advanceTimersByTime(4000)
    })
    for (const seat of [2, 4] as const) expect(result.current.state.ground[seat]).toBeGreaterThan(49)
    // Riding straight on, a person claims nothing.
    for (const seat of [1, 3] as const) expect(result.current.state.ground[seat]).toBeLessThanOrEqual(49)
  })

  it('ends a party round when the last person in it goes out, the CPUs left placed by their ground', async () => {
    seedRandom(7)
    const { result } = await renderHook(() => useTurfState({ ...PARTY, width: 800, height: 1000, cpuSeats: SEATS_TWO_TO_FOUR }))
    const { out } = result.current.state
    await act(async () => {
      result.current.beginPlaying()
    })
    // Player 1 never steers: straight up the board and off the top.
    await act(async () => {
      jest.advanceTimersByTime(8000)
    })
    const { phase, outcome, players, ground, seats, events } = result.current.state
    expect(phase).toBe('roundOver')
    expect(outcome?.reason).toBe('cpus')
    expect(players[1].alive).toBe(false)
    expect(events.crashed).toEqual([1])
    expect(outcome?.places).toEqual({ 1: 4, ...Object.fromEntries(SEATS_TWO_TO_FOUR.map((seat) => [seat, 1 + seats.filter((other) => ground[other]! > ground[seat]!).length])) })
    // It went out as the round ended, so the board's crash plays out before the card shows.
    expect(result.current.state.out).toBe(out)
    expect(result.current.timeLeftMs).toBeGreaterThan(0)
  })

  it('plays on with a person in it, and starts over with everyone in', async () => {
    seedRandom(7)
    const { result } = await renderHook(() => useTurfState({ ...PARTY, width: 800, height: 1000, cpuSeats: SEATS_TWO_AND_FOUR }))
    await act(async () => {
      result.current.beginPlaying()
    })
    // Player 3 rides straight off the left edge, player 1 turning in circles at home.
    const circle = { up: 'right', right: 'down', down: 'left', left: 'up' } as const
    for (let i = 0; i < 40; i++) {
      await act(async () => {
        result.current.turn(1, circle[result.current.state.players[1].direction])
        jest.advanceTimersByTime(100)
      })
    }
    expect(result.current.state.players[3]!.alive).toBe(false)
    expect(result.current.state.phase).toBe('playing')
    expect(result.current.state.out).toEqual({ 3: 4 })
    await act(async () => {
      result.current.rematch()
    })
    expect(result.current.state.phase).toBe('onboarding')
    expect(result.current.state.out).toEqual({})
  })

  it('turns up a pickup once playing with powerups on, and none with them off', async () => {
    const on = await renderHook(() => useTurfState({ ...PARAMS, options: { ...DEFAULT_TURF_OPTIONS, powerups: ['dash'] } }))
    const off = await renderHook(() => useTurfState(PARAMS))
    await act(async () => {
      on.result.current.beginPlaying()
      off.result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(200)
    })
    expect(on.result.current.state.pickups).toHaveLength(1)
    expect(off.result.current.state.pickups).toEqual([])
  })

  it('leaves the round alone when a player with nothing held taps', async () => {
    const { result } = await renderHook(() => useTurfState(PARAMS))
    await act(async () => {
      result.current.beginPlaying()
    })
    const before = result.current.state
    await act(async () => {
      result.current.activate(1)
    })
    expect(result.current.state).toBe(before)
  })

  it('starts over on rematch', async () => {
    const { result } = await renderHook(() => useTurfState(PARAMS))
    const start = result.current.state
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await act(async () => {
      result.current.rematch()
    })
    expect(result.current.state.phase).toBe('onboarding')
    expect(result.current.state.players).toEqual(start.players)
    expect(result.current.timeLeftMs).toBe(DEFAULT_TURF_OPTIONS.roundSeconds * 1000)
  })

  // Ticks ran inside React's render of the round, the CPU's turn with them (Trap's too, until 2026-11-29).
  it('ticks in its frame loop, never inside a render, and renders once a frame', async () => {
    let renders = 0
    const { result } = await renderHook(() => {
      renders++
      mockRendering = true
      const round = useTurfState({ ...PARAMS_VS_CPU })
      mockRendering = false
      return round
    })
    await act(async () => result.current.beginPlaying())
    await act(async () => {
      jest.advanceTimersByTime(32)
    })
    mockTicks.length = 0
    const before = { renders, tick: result.current.state.tick }
    // A frame held up for three steps.
    await act(async () => {
      jest.setSystemTime(Date.now() + 150)
      jest.advanceTimersByTime(16)
    })
    expect(result.current.state.tick - before.tick).toBe(3)
    expect(mockTicks).toEqual([false, false, false])
    expect(renders - before.renders).toBe(1)
  })
})
