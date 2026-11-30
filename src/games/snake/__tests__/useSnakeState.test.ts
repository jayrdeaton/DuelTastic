import { act, renderHook } from '@testing-library/react-native'

import { SNAKE_SPEED_TIER_INTERVAL_MS } from '@/games/snake/constants/snake'
import { useSnakeState } from '@/games/snake/hooks/useSnakeState'
import { SnakeRoundSettings } from '@/games/snake/types'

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
