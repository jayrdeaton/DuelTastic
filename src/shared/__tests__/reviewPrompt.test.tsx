import { act, render, renderHook } from '@testing-library/react-native'

import MatchOverDialog from '@/shared/match/MatchOverDialog'
import type { RoundOutcome } from '@/shared/match/types'
import { reviewPrompt, useGoodMoment } from '@/shared/reviewPrompt'

const goodMoment = jest.mocked(reviewPrompt.goodMoment)

const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms))

beforeEach(() => {
  goodMoment.mockClear()
  jest.useFakeTimers()
})
afterEach(() => jest.useRealTimers())

describe('useGoodMoment', () => {
  it('counts a good moment once, when it has held for a beat', async () => {
    const { rerender } = await renderHook(({ good }: { good: boolean }) => useGoodMoment(good), { initialProps: { good: false } })
    await wait(5000)
    expect(goodMoment).not.toHaveBeenCalled()

    await rerender({ good: true })
    await wait(500)
    expect(goodMoment).not.toHaveBeenCalled()
    await wait(5000)
    expect(goodMoment).toHaveBeenCalledTimes(1)
  })

  // So the prompt never comes up over the next game.
  it('drops one left at once', async () => {
    const { unmount } = await renderHook(() => useGoodMoment(true))
    await wait(500)
    await unmount()
    await wait(5000)
    expect(goodMoment).not.toHaveBeenCalled()
  })
})

describe('what counts', () => {
  const COLORS = { 1: '#E53935', 2: '#1E88E5' } as Parameters<typeof MatchOverDialog>[0]['colors']
  const matchOver = async (winners: (1 | 2)[], cpuSeats: 2[]) => {
    await render(<MatchOverDialog roundHistory={winners.map((winner) => ({ type: 'win', winner }) as RoundOutcome)} seats={[1, 2]} cpuSeats={cpuSeats} colors={COLORS} gameMode={cpuSeats.length ? 'vsCpu' : 'twoPlayer'} onExit={jest.fn()} />)
    await wait(5000)
  }

  it.each([
    ['a match won against the CPU', [1, 1, 2] as (1 | 2)[], [2] as 2[], 1],
    ['a match lost to the CPU', [2, 2, 1] as (1 | 2)[], [2] as 2[], 0],
    ['a match either person won', [2, 2, 1] as (1 | 2)[], [] as 2[], 1],
    ['a tied match', [1, 2] as (1 | 2)[], [] as 2[], 0]
  ])('%s', async (_name, winners, cpuSeats, times) => {
    await matchOver(winners, cpuSeats)
    expect(goodMoment).toHaveBeenCalledTimes(times)
  })
})
