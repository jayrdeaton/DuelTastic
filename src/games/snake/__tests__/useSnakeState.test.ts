import { act, renderHook } from '@testing-library/react-native'

import { SNAKE_SPEED_TIER_INTERVAL_MS } from '@/games/snake/constants/snake'
import { type SnakeRoundMode, useSnakeState } from '@/games/snake/hooks/useSnakeState'
import type { SnakeCount, SnakeId, SnakeRoundSettings } from '@/games/snake/types'

// Whether each tick was played while React was rendering the game (see 'the round' below).
let mockRendering = false
const mockTicks: boolean[] = []
jest.mock('@/games/snake/utils/snakeEngine', () => {
  const engine = jest.requireActual('@/games/snake/utils/snakeEngine')
  return {
    ...engine,
    tickSnake: (...args: unknown[]) => {
      mockTicks.push(mockRendering)
      return engine.tickSnake(...args)
    }
  }
})

const GRID = { cols: 30, rows: 30 }
const SETTINGS: SnakeRoundSettings = { wrapEdges: true, speedTier: 'normal', arenaVariant: 'open', enabledPowerups: [] }
const INTERVAL = SNAKE_SPEED_TIER_INTERVAL_MS.normal
// The CPU's seats, the same arrays from render to render, as the play screen's are.
const CPUS_2_4 = [2, 4] as const
const CPUS_2_3_4 = [2, 3, 4] as const

// Regression coverage for F084/F085: the tick loop used to run whenever the round was 'playing',
// with no way to hold it, so the snakes kept moving behind an open dialog or a backgrounded app.
describe('useSnakeState paused', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  async function startRound(paused: boolean) {
    const rendered = await renderHook(({ paused: p }: { paused: boolean }) => useSnakeState(GRID, 'solo', SETTINGS, 'normal', undefined, 1, undefined, p), { initialProps: { paused } })
    await act(async () => {
      rendered.result.current.beginPlaying()
    })
    return rendered
  }

  async function advance(ms: number) {
    await act(async () => {
      jest.advanceTimersByTime(ms)
    })
  }

  it('ticks while playing and not paused', async () => {
    const { result } = await startRound(false)
    await advance(INTERVAL * 5)
    expect(result.current.state.tick).toBeGreaterThan(0)
  })

  it('holds the round still while paused, and resumes on unpause', async () => {
    const { result, rerender } = await startRound(true)
    await advance(INTERVAL * 5)
    expect(result.current.state.tick).toBe(0)

    await act(async () => {
      rerender({ paused: false })
    })
    await advance(INTERVAL * 5)
    expect(result.current.state.tick).toBeGreaterThan(0)
  })

  it('stops ticking when a pause lands mid-round', async () => {
    const { result, rerender } = await startRound(false)
    await advance(INTERVAL * 5)
    const tickAtPause = result.current.state.tick
    expect(tickAtPause).toBeGreaterThan(0)

    await act(async () => {
      rerender({ paused: true })
    })
    await advance(INTERVAL * 5)
    expect(result.current.state.tick).toBe(tickAtPause)
  })
})

describe('useSnakeState turns', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('takes a quick double swipe on the next two ticks without rendering for either', async () => {
    let renders = 0
    const { result } = await renderHook(() => {
      renders += 1
      return useSnakeState(GRID, 'solo', SETTINGS, 'normal', undefined, 1, undefined, false)
    })
    await act(async () => {
      result.current.beginPlaying()
    })
    const start = result.current.state.snakes[0].direction
    const across = start === 'up' || start === 'down' ? 'left' : 'up'
    const back = ({ up: 'down', down: 'up', left: 'right', right: 'left' } as const)[start]
    const rendersBefore = renders
    await act(async () => {
      result.current.turn(1, across)
      result.current.turn(1, back)
    })
    expect(renders).toBe(rendersBefore)
    await act(async () => {
      jest.advanceTimersByTime(INTERVAL * 4)
    })
    // A U-turn: only both swipes, one a tick, can leave it heading back the way it came.
    expect(result.current.state.snakes[0].alive).toBe(true)
    expect(result.current.state.snakes[0].direction).toBe(back)
  })

  it("takes a party's four turns in one tick, without rendering for any of them", async () => {
    let renders = 0
    const { result } = await renderHook(() => {
      renders += 1
      return useSnakeState(GRID, 'party', SETTINGS, 'normal', undefined, 1, undefined, false, 4)
    })
    await act(async () => {
      result.current.beginPlaying()
    })
    expect(result.current.state.snakes.map((s) => [s.id, s.direction])).toEqual([
      [1, 'up'],
      [2, 'down'],
      [3, 'left'],
      [4, 'right']
    ])
    const rendersBefore = renders
    await act(async () => {
      result.current.turn(4, 'up')
      result.current.turn(1, 'right')
      result.current.turn(3, 'down')
      result.current.turn(2, 'left')
    })
    expect(renders).toBe(rendersBefore)
    await act(async () => {
      jest.advanceTimersByTime(INTERVAL * 2)
    })
    expect(result.current.state.snakes.map((s) => [s.id, s.direction])).toEqual([
      [1, 'right'],
      [2, 'left'],
      [3, 'down'],
      [4, 'up']
    ])
  })
})

// A CPU's snake moves by itself, in whichever of a round's seats it is; a person's only by their turns.
describe("useSnakeState's CPUs", () => {
  const OPEN: SnakeRoundSettings = { ...SETTINGS, wrapEdges: false }

  beforeEach(() => {
    jest.useFakeTimers()
    // The same food every time.
    jest.spyOn(Math, 'random').mockReturnValue(0.5)
  })
  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  async function playFor(ticks: number, mode: SnakeRoundMode, cpuSeats?: readonly SnakeId[], settings = OPEN, snakeCount: SnakeCount = mode === 'party' ? 4 : 2) {
    const headings: Partial<Record<SnakeId, Set<string>>> = {}
    const rendered = await renderHook(() => {
      const game = useSnakeState(GRID, mode, settings, 'hard', undefined, 1, undefined, false, snakeCount, cpuSeats)
      for (const { id, direction } of game.state.snakes) (headings[id] ??= new Set()).add(direction)
      return game
    })
    await act(async () => rendered.result.current.beginPlaying())
    for (let i = 0; i < ticks; i++) await act(async () => jest.advanceTimersByTime(INTERVAL))
    return { ...rendered, turned: (Object.keys(headings).map(Number) as SnakeId[]).filter((id) => headings[id]!.size > 1) }
  }

  it('drive the snakes in their seats and leave the people’s alone', async () => {
    expect((await playFor(10, 'party', CPUS_2_4)).turned).toEqual([2, 4])
    expect((await playFor(10, 'party', CPUS_2_3_4)).turned).toEqual([2, 3, 4])
    expect((await playFor(10, 'party')).turned).toEqual([])
  })

  it('is snake 2 against the CPU, and none with two people', async () => {
    expect((await playFor(9, 'vsCpu')).turned).toEqual([2])
    expect((await playFor(9, 'twoPlayer')).turned).toEqual([])
  })

  it('end the round when the last person goes out, ranked by score', async () => {
    // Snake 1 rides straight into the edge.
    const { result } = await playFor(30, 'party', CPUS_2_3_4)
    const { state } = result.current
    expect(state.phase).toBe('roundOver')
    expect(state.snakes.map((s) => s.alive)).toEqual([false, true, true, true])
    const { places } = state.outcome!
    expect(places![1]).toBe(4)
    const left = ([2, 3, 4] as const).map((id) => ({ place: places![id]!, score: state.snakes[id - 1].score }))
    for (const a of left) for (const b of left) expect(Math.sign(b.score - a.score)).toBe(Math.sign(a.place - b.place))
    // It stays over.
    const { tick } = state
    await act(async () => jest.advanceTimersByTime(INTERVAL * 4))
    expect(result.current.state.tick).toBe(tick)
  })

  it('play on while a person is in', async () => {
    // Snakes 1 and 3 are people's. Snake 3 turns off its straight way to the edge, so it's out after snake 1.
    const { result } = await playFor(4, 'party', CPUS_2_4)
    await act(async () => result.current.turn(3, 'up'))
    const isAlive = (id: SnakeId) => result.current.state.snakes[id - 1].alive
    for (let i = 0; i < 20; i++) await act(async () => jest.advanceTimersByTime(INTERVAL))
    expect([1, 2, 3, 4].map((id) => isAlive(id as SnakeId))).toEqual([false, true, true, true])
    expect(result.current.state).toMatchObject({ phase: 'playing', outcome: null, out: { 1: 4 } })
    for (let i = 0; i < 10; i++) await act(async () => jest.advanceTimersByTime(INTERVAL))
    expect([1, 2, 3, 4].map((id) => isAlive(id as SnakeId))).toEqual([false, true, false, true])
    expect(result.current.state).toMatchObject({ phase: 'roundOver', outcome: { places: { 1: 4, 3: 3 } } })
  })

  it('are none of a party of people, which goes on to its last snake', async () => {
    const { result } = await playFor(4, 'party')
    await act(async () => result.current.turn(3, 'up'))
    // The other three ride straight into their edges together.
    for (let i = 0; i < 30; i++) await act(async () => jest.advanceTimersByTime(INTERVAL))
    expect(result.current.state).toMatchObject({ phase: 'roundOver', outcome: { type: 'win', winner: 3, places: { 1: 2, 2: 2, 3: 1, 4: 2 } } })
  })

  it('come back for the next game on retry', async () => {
    const { result } = await playFor(30, 'party', CPUS_2_3_4)
    await act(async () => result.current.retry())
    expect(result.current.state).toMatchObject({ phase: 'playing', tick: 0, outcome: null, out: {} })
    await act(async () => result.current.beginPlaying())
    await act(async () => jest.advanceTimersByTime(INTERVAL * 4))
    expect(result.current.state.snakes.every((s) => s.alive)).toBe(true)
    expect(result.current.state.tick).toBeGreaterThan(0)
  })
})

// A tick runs in the game's frame loop, never inside React's render of it. It used to run in a setState
// updater, so each render of the screen held every tick it was catching up and the CPU's searches with
// them: 95 ms a render on an LG Stylo 6 (CLAUDE.md, "Android performance on the LG Stylo 6").
describe('the round', () => {
  // One animation frame at a time, at the time it's given.
  let frame: ((time: number) => void) | null = null
  const playFrame = async (time: number) => {
    await act(async () => {
      const callback = frame
      frame = null
      callback?.(time)
    })
  }

  beforeEach(() => {
    mockTicks.length = 0
    frame = null
    jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
      frame = callback
      return 1
    })
    jest.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  it('ticks in its frame loop, and renders once a frame however many ticks that frame caught up', async () => {
    let renders = 0
    const { result } = await renderHook(() => {
      renders++
      mockRendering = true
      const game = useSnakeState(GRID, 'vsCpu', SETTINGS, 'hard')
      mockRendering = false
      return game
    })
    await act(async () => result.current.beginPlaying())

    await playFrame(1000)
    for (const [time, ticks] of [
      [1000 + INTERVAL, 1],
      [1000 + INTERVAL * 4, 3],
      [1000 + INTERVAL * 4 + INTERVAL / 4, 0]
    ]) {
      const before = { renders, ticks: mockTicks.length, tick: result.current.state.tick }
      await playFrame(time)
      expect(mockTicks.length - before.ticks).toBe(ticks)
      expect(result.current.state.tick - before.tick).toBe(ticks)
      expect(renders - before.renders).toBe(ticks > 0 ? 1 : 0)
    }
    expect(mockTicks).not.toContain(true)
  })

  it('drops what it can’t catch up, stops when the game ends part way through a frame, and starts over on retry', async () => {
    const { result } = await renderHook(() => useSnakeState(GRID, 'solo', { ...SETTINGS, wrapEdges: false }, 'normal'))
    await act(async () => result.current.beginPlaying())
    await playFrame(0)
    await playFrame(INTERVAL * 50)
    expect(result.current.state.tick).toBe(4)

    // Straight into the edge: the frames go on until the game is over, and no tick follows it.
    let time = INTERVAL * 50
    while (result.current.state.phase === 'playing') await playFrame((time += INTERVAL * 4))
    const ticks = mockTicks.length
    await playFrame(time + INTERVAL * 4)
    expect(mockTicks.length).toBe(ticks)

    await act(async () => result.current.retry())
    expect(result.current.state).toMatchObject({ phase: 'playing', tick: 0 })
    await playFrame(time + INTERVAL * 8)
    expect(result.current.state.tick).toBe(0)
  })
})
