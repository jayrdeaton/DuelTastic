import { act, renderHook } from '@testing-library/react-native'

import { type Player, TWO_SEATS } from '@/shared/match/types'

import { DEFAULT_TAG_OPTIONS, TAG_HEAT_MS } from '../constants'
import { useTagState, type UseTagStateParams } from '../useTagState'

// A requestAnimationFrame that advances with Jest's fake timers, as in Turf's hook tests.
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
const SEAT_TWO_CPU: readonly Player[] = [2]

const PARAMS: UseTagStateParams = { seats: TWO_SEATS, width: 374, height: 836, cellPx: 22, intervalMs: 50, layout: 'faceToFace', p1OnRight: false, options: DEFAULT_TAG_OPTIONS, startingIt: 2, cpuSeats: NO_CPUS, cpuDifficulty: 'hard', paused: false }

describe('useTagState', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    installFakeRaf()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('waits for beginPlaying', async () => {
    const { result } = await renderHook(() => useTagState(PARAMS))
    const start = result.current.state.players[1].head
    await act(async () => {
      jest.advanceTimersByTime(1000)
    })
    expect(result.current.state.phase).toBe('onboarding')
    expect(result.current.state.players[1].head).toEqual(start)
  })

  it('takes a quick double swipe on the next two steps without rendering for either', async () => {
    let renders = 0
    const { result } = await renderHook(() => {
      renders += 1
      return useTagState({ ...PARAMS, options: { ...DEFAULT_TAG_OPTIONS, arena: 'open' } })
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
    // Across one cell, then back the way it came: with one slot the second swipe replaced the first.
    const p1 = result.current.state.players[1]
    expect(p1.direction).toBe(back)
    if (across === 'left') expect(p1.head.x).toBe(start.head.x - 1)
    else expect(p1.head.y).toBe(start.head.y - 1)
  })

  it('steps at its interval once playing', async () => {
    const { result } = await renderHook(() => useTagState(PARAMS))
    const startY = result.current.state.players[1].head.y
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    // About six 50ms steps, give or take the frame the loop starts on.
    const moved = startY - result.current.state.players[1].head.y
    expect(moved).toBeGreaterThanOrEqual(4)
    expect(moved).toBeLessThanOrEqual(6)
  })

  // The riders move a little every frame, but the screen only redraws for a step, a tick or the
  // clock's second.
  it('hands React a new state only when something on screen changes', async () => {
    let renders = 0
    const { result } = await renderHook(() => {
      renders++
      return useTagState({ ...PARAMS, intervalMs: 200 })
    })
    await act(async () => {
      result.current.beginPlaying()
    })
    const before = renders
    // A frame at a time, so React renders between frames as it would on screen.
    for (let frame = 0; frame < 62; frame++) {
      await act(async () => {
        jest.advanceTimersByTime(16)
      })
    }
    // About 60 frames: 5 ticks, 5 steps for one rider and 5 or 6 for It, and the clock's second.
    expect(result.current.state.tick).toBeGreaterThanOrEqual(4)
    expect(renders - before).toBeGreaterThan(5)
    expect(renders - before).toBeLessThan(25)
  })

  it('stops the steps and the clock while paused', async () => {
    const { result, rerender } = await renderHook((props: UseTagStateParams) => useTagState(props), { initialProps: PARAMS })
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(100)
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

  it('ends the round on the clock, against whoever is It on Hot Potato', async () => {
    const { result } = await renderHook(() => useTagState({ ...PARAMS, width: 900, options: { ...DEFAULT_TAG_OPTIONS, arena: 'open', roundSeconds: 0.2 }, layout: 'sideBySide' }))
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(400)
    })
    expect(result.current.state.phase).toBe('roundOver')
    expect(result.current.state.outcome).toEqual({ type: 'win', winner: 1 })
    expect(result.current.timeLeftMs).toBe(0)
  })

  it('lets the CPU steer seat 2', async () => {
    const { result } = await renderHook(() => useTagState({ ...PARAMS, cpuSeats: SEAT_TWO_CPU }))
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(3000)
    })
    // Seat 1 rides straight up into the edge; the CPU, It, comes and tags it.
    expect(result.current.state.tags).toBeGreaterThan(0)
  })

  it('turns up a box once playing with powerups on, and uses a held one on a tap', async () => {
    const { result } = await renderHook(() => useTagState({ ...PARAMS, options: { ...DEFAULT_TAG_OPTIONS, powerups: ['tangle'] } }))
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(100)
    })
    expect(result.current.state.pickups).toHaveLength(1)
    const before = result.current.state
    await act(async () => {
      result.current.activate(1)
    })
    // Nothing held yet: nothing happens.
    expect(result.current.state).toBe(before)
  })

  it('starts over on rematch, with whoever the round screen says is It', async () => {
    const { result, rerender } = await renderHook((props: UseTagStateParams) => useTagState(props), { initialProps: PARAMS })
    await act(async () => {
      result.current.beginPlaying()
    })
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await rerender({ ...PARAMS, startingIt: 1 })
    await act(async () => {
      result.current.rematch()
    })
    expect(result.current.state.phase).toBe('onboarding')
    expect(result.current.state.it).toBe(1)
    expect(result.current.state.tick).toBe(0)
    expect(result.current.timeLeftMs).toBe(DEFAULT_TAG_OPTIONS.roundSeconds * 1000)
  })
})

// A party round of people. With CPUs among them: partyCpu.test.ts.
describe('useTagState with four riders', () => {
  const SEATS: readonly Player[] = [1, 2, 3, 4]
  // On Tag's old cells at 50ms, with a round length no heat goes by.
  const PARTY: UseTagStateParams = { ...PARAMS, seats: SEATS, width: 1320, height: 880, p1OnRight: true, options: { ...DEFAULT_TAG_OPTIONS, arena: 'open', roundSeconds: 1 } }

  beforeEach(() => {
    jest.useFakeTimers()
    installFakeRaf()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  const play = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms)
    })
  }

  it('takes four turns swiped in one tick, without rendering for any of them', async () => {
    let renders = 0
    const { result } = await renderHook(() => {
      renders += 1
      return useTagState(PARTY)
    })
    await act(async () => {
      result.current.beginPlaying()
    })
    const headings = () => SEATS.map((seat) => result.current.state.players[seat]!.direction)
    expect(headings()).toEqual(['up', 'down', 'left', 'right'])
    const rendersBefore = renders
    await act(async () => {
      result.current.turn(1, 'left')
      result.current.turn(2, 'right')
      result.current.turn(3, 'down')
      result.current.turn(4, 'up')
    })
    expect(renders).toBe(rendersBefore)
    const starts = SEATS.map((seat) => result.current.state.players[seat]!.head)
    await play(120)
    expect(headings()).toEqual(['left', 'right', 'down', 'up'])
    const moved = SEATS.map((seat, i) => [result.current.state.players[seat]!.head.x - starts[i].x, result.current.state.players[seat]!.head.y - starts[i].y].map(Math.sign))
    expect(moved).toEqual([
      [-1, 0],
      [1, 0],
      [0, 1],
      [0, -1]
    ])
  })

  it('plays Hot Potato in heats on their own clock, whatever the round length, until one rider is left', async () => {
    // Each rides off into the edge nearest them and stays there, so nobody's tagged.
    const { result } = await renderHook(() => useTagState(PARTY))
    await act(async () => {
      result.current.beginPlaying()
      for (const seat of SEATS) result.current.turn(seat, seat === 2 || seat === 4 ? 'up' : 'down')
    })
    expect(result.current.timeLeftMs).toBe(TAG_HEAT_MS)
    await play(1000)
    expect(Math.ceil(result.current.timeLeftMs / 1000)).toBe(30)
    await play(28000)
    expect(result.current.state.out).toEqual({})
    expect(Math.ceil(result.current.timeLeftMs / 1000)).toBe(2)
    await play(1500)
    expect(result.current.state.out).toEqual({ 2: 4 })
    expect(result.current.state.phase).toBe('playing')
    expect(Math.ceil(result.current.timeLeftMs / 1000)).toBe(30)

    const out = result.current.state.out
    await play(5000)
    expect(result.current.state.out).toBe(out)
    await play(60000)
    expect(result.current.state.phase).toBe('roundOver')
    expect(result.current.timeLeftMs).toBe(0)
    expect(Object.values(result.current.state.outcome!.places!).sort()).toEqual([1, 2, 3, 4])
    expect(result.current.state.tags).toBe(0)

    // Play Again starts over with nobody out.
    await act(async () => {
      result.current.rematch()
    })
    expect(result.current.state.out).toEqual({})
    expect(result.current.state.phase).toBe('onboarding')
    expect(result.current.timeLeftMs).toBe(TAG_HEAT_MS)
  })

  // A heat is a whole number of ticks, which can come to a few ms over TAG_HEAT_MS (1143 of 26.25ms here).
  it('never shows more than a heat on the clock', async () => {
    const { result } = await renderHook(() => useTagState({ ...PARTY, cellPx: 5, intervalMs: 26.25 }))
    expect(result.current.timeLeftMs).toBe(TAG_HEAT_MS)
  })

  it('plays Least Time It on the round’s clock, with everyone’s place', async () => {
    const { result } = await renderHook(() => useTagState({ ...PARTY, options: { ...PARTY.options, rule: 'leastIt' } }))
    await act(async () => {
      result.current.beginPlaying()
    })
    expect(result.current.timeLeftMs).toBe(1000)
    await play(1200)
    expect(result.current.state.phase).toBe('roundOver')
    // Seat 2 was It throughout; the others never.
    expect(result.current.state.outcome).toEqual({ type: 'draw', places: { 1: 1, 2: 4, 3: 1, 4: 1 } })
  })

  it('hands React a new state only when something on screen changes', async () => {
    let renders = 0
    const { result } = await renderHook(() => {
      renders++
      return useTagState({ ...PARTY, intervalMs: 200 })
    })
    await act(async () => {
      result.current.beginPlaying()
    })
    const before = renders
    for (let frame = 0; frame < 62; frame++) await play(16)
    expect(result.current.state.tick).toBeGreaterThanOrEqual(4)
    // Four riders' steps and the clock's second over about 60 frames: 5 ticks, 5 or 6 of It's steps.
    expect(renders - before).toBeGreaterThan(5)
    expect(renders - before).toBeLessThan(25)
  })
})
