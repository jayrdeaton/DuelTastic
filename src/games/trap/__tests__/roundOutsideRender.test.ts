import { act, renderHook } from '@testing-library/react-native'

import { SPEED_TIER_INTERVAL_MS } from '@/games/trap/constants/game'
import { useGameState } from '@/games/trap/hooks/useGameState'
import type { RoundSettings } from '@/games/trap/types'

// A tick runs in the round's frame loop, never inside React's render of the round. It used to run in a
// setState updater, so each render of the round held every tick it was catching up and the CPU's search
// with them, up to a quarter of a second on an LG Stylo 6 (CLAUDE.md, "Android performance on the LG
// Stylo 6").
let mockRendering = false
const mockTicks: boolean[] = []
jest.mock('@/games/trap/utils/gameEngine', () => {
  const engine = jest.requireActual('@/games/trap/utils/gameEngine')
  return {
    ...engine,
    tickGame: (...args: unknown[]) => {
      mockTicks.push(mockRendering)
      return engine.tickGame(...args)
    }
  }
})

const SETTINGS: RoundSettings = { speedTier: 'fast', speedRampEnabled: false, gameMode: 'vsCpu', cpuDifficulty: 'hard', gridSizeTier: 'medium', trailSpeedTier: 'off', controlScheme: { 1: 'wasd', 2: 'arrows' }, enabledPowerups: [], arenaVariant: 'open', extendIntoSafeArea: false, partyFullScreen: true, wrapEdges: false }
const COLORS = { 1: '#3B82F6', 2: '#EF4444' }

// One animation frame at a time, at the time it's given.
let frame: ((time: number) => void) | null = null
function playFrame(time: number) {
  const callback = frame
  frame = null
  callback?.(time)
}

describe('the round', () => {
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
      const round = useGameState(800, 800, SETTINGS, COLORS, 'faceToFace', true)
      mockRendering = false
      return round
    })
    await act(async () => result.current.beginPlaying())

    const tickMs = SPEED_TIER_INTERVAL_MS.fast
    await act(async () => playFrame(1000))
    for (const [time, ticks] of [
      [1000 + tickMs, 1],
      [1000 + tickMs * 4, 3],
      [1000 + tickMs * 4 + tickMs / 4, 0]
    ]) {
      const before = { renders, ticks: mockTicks.length, tick: result.current.state.tick }
      await act(async () => playFrame(time))
      expect(mockTicks.length - before.ticks).toBe(ticks)
      expect(result.current.state.tick - before.tick).toBe(ticks)
      expect(renders - before.renders).toBe(ticks > 0 ? 1 : 0)
    }
    expect(mockTicks).not.toContain(true)
  })

  it('drops what it can’t catch up, and stops when the round ends part way through a frame', async () => {
    const { result } = await renderHook(() => useGameState(800, 800, SETTINGS, COLORS, 'faceToFace', true))
    await act(async () => result.current.beginPlaying())
    const tickMs = SPEED_TIER_INTERVAL_MS.fast
    await act(async () => playFrame(0))
    await act(async () => playFrame(tickMs * 50))
    expect(result.current.state.tick).toBe(4)
    await act(async () => playFrame(tickMs * 51))
    expect(result.current.state.tick).toBe(5)

    // Straight up into the edge: the frames go on until the round is over, and no tick follows it.
    let time = tickMs * 51
    while (result.current.state.phase === 'playing') await act(async () => playFrame((time += tickMs * 4)))
    const ticks = mockTicks.length
    expect(result.current.state.outcome).toEqual({ type: 'win', winner: 2 })
    await act(async () => playFrame(time + tickMs * 4))
    expect(mockTicks.length).toBe(ticks)
  })
})
